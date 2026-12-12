import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  aiChat,
  aiState,
  aiTranscribe,
  aiVision,
  AiQuotaError,
  AiUnavailable,
  AiFailed,
  extractText,
  isQuotaError,
  mockAi,
  secondsToUtcMidnight,
  DEFAULT_TEXT_MODEL,
  DEFAULT_STT_MODEL,
} from '../src/worker/combo/ai.ts';

/** In-memory KV with the same methods the code uses. */
function fakeKv() {
  const data = new Map<string, string>();
  return {
    data,
    async get(key: string) {
      return data.get(key) ?? null;
    },
    async put(key: string, value: string) {
      data.set(key, value);
    },
    async delete(key: string) {
      data.delete(key);
    },
  };
}

/** A fake `env.AI` that records calls and answers like the real binding. */
function fakeAi(answer: (model: string, inputs: Record<string, unknown>) => unknown) {
  const calls: { model: string; inputs: Record<string, unknown> }[] = [];
  return {
    calls,
    binding: {
      async run(model: string, inputs: Record<string, unknown>) {
        calls.push({ model, inputs });
        return answer(model, inputs);
      },
    },
  };
}

test('extractText reads classic {response}, OpenAI-style {choices} and strips <think>', () => {
  assert.equal(extractText({ response: 'سلام' }), 'سلام');
  assert.equal(extractText({ choices: [{ message: { content: '<think>…</think> مرحبا' } }] }), 'مرحبا');
  assert.equal(extractText({ response: { products: [] } }), '{"products":[]}');
  assert.equal(extractText(null), '');
});

test('aiChat calls the binding with the default Gemma model, messages and thinking switched off', async () => {
  const ai = fakeAi(() => ({ choices: [{ message: { content: 'وصف قصير' } }] }));
  const env = { AI: ai.binding, KV: fakeKv() };
  const text = await aiChat(env, [{ role: 'user', content: 'اكتب وصفاً' }], { maxTokens: 100 });
  assert.equal(text, 'وصف قصير');
  assert.equal(ai.calls[0].model, DEFAULT_TEXT_MODEL);
  assert.deepEqual(ai.calls[0].inputs.messages, [{ role: 'user', content: 'اكتب وصفاً' }]);
  assert.equal(ai.calls[0].inputs.max_tokens, 100);
  assert.deepEqual(ai.calls[0].inputs.chat_template_kwargs, { enable_thinking: false });
});

test('a model override without the thinking switch gets plain inputs', async () => {
  const ai = fakeAi(() => ({ response: 'ok' }));
  await aiChat({ AI: ai.binding, AI_TEXT_MODEL: '@cf/meta/llama-3.3-70b-instruct-fp8-fast' }, [{ role: 'user', content: 'x' }], { maxTokens: 10 });
  assert.equal(ai.calls[0].model, '@cf/meta/llama-3.3-70b-instruct-fp8-fast');
  assert.equal(ai.calls[0].inputs.chat_template_kwargs, undefined);
});

test('no binding -> AiUnavailable (callers fall back to the no-AI path)', async () => {
  await assert.rejects(aiChat({}, [{ role: 'user', content: 'x' }], { maxTokens: 10 }), AiUnavailable);
});

test('daily allocation error 3036 -> AiQuotaError, remembered until UTC midnight, no more calls today', async () => {
  const kv = fakeKv();
  const ai = fakeAi(() => {
    throw new Error('AiError: 3036: You have used up your daily free allocation of 10,000 neurons.');
  });
  const env = { AI: ai.binding, KV: kv };
  await assert.rejects(aiChat(env, [{ role: 'user', content: 'x' }], { maxTokens: 10 }), AiQuotaError);
  assert.equal(await aiState(env), 'quota');
  await assert.rejects(aiChat(env, [{ role: 'user', content: 'y' }], { maxTokens: 10 }), AiQuotaError);
  assert.equal(ai.calls.length, 1, 'second call must not reach Workers AI');
  assert.ok(isQuotaError(new Error('used up your daily free allocation')));
  assert.ok(!isQuotaError(new Error('3040 Capacity temporarily exceeded')));
});

test('other errors -> AiFailed, state "error" (or "local" on the seller PC)', async () => {
  const kv = fakeKv();
  const ai = fakeAi(() => {
    throw new Error('3040: Capacity temporarily exceeded');
  });
  await assert.rejects(aiChat({ AI: ai.binding, KV: kv }, [{ role: 'user', content: 'x' }], { maxTokens: 10 }), AiFailed);
  assert.equal(await aiState({ AI: ai.binding, KV: kv }), 'error');
  assert.equal(await aiState({ AI: ai.binding, KV: kv, DEV_LOGIN: '1' }), 'local');
  assert.equal(await aiState({ KV: fakeKv() }), 'off');
  assert.equal(await aiState({ AI: ai.binding, KV: fakeKv() }), 'on');
  assert.equal(await aiState({ AI_MOCK: '1' }), 'mock');
});

test('aiVision sends an OpenAI-style image_url data URL to the vision model', async () => {
  const ai = fakeAi(() => ({ choices: [{ message: { content: '{"products":[]}' } }] }));
  await aiVision({ AI: ai.binding }, { base64: 'AAAA', mime: 'image/jpeg' }, 'system', 'read');
  const user = (ai.calls[0].inputs.messages as { role: string; content: unknown }[])[1];
  assert.deepEqual(user.content, [
    { type: 'text', text: 'read' },
    { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,AAAA' } },
  ]);
});

test('aiTranscribe sends base64 audio + Arabic to Whisper large v3 turbo', async () => {
  const ai = fakeAi(() => ({ text: '  بغيت نطلب  ' }));
  const text = await aiTranscribe({ AI: ai.binding }, new Uint8Array([1, 2, 3]).buffer, 'ar');
  assert.equal(text, 'بغيت نطلب');
  assert.equal(ai.calls[0].model, DEFAULT_STT_MODEL);
  assert.deepEqual(ai.calls[0].inputs, { audio: 'AQID', task: 'transcribe', language: 'ar', vad_filter: true });
});

test('AI_MOCK=1 answers locally in the same shapes', async () => {
  const env = { AI_MOCK: '1' };
  assert.match(await aiTranscribe(env, new ArrayBuffer(4)), /تجربة محلية/);
  const menu = await aiChat(env, [{ role: 'system', content: 'Answer {"products":[...]}' }, { role: 'user', content: 'كعب الغزال 120 درهم\nأتاي 15 DH' }], { maxTokens: 10 });
  assert.deepEqual(JSON.parse(menu).products.map((p: { name: string; price: number }) => [p.name, p.price]), [['كعب الغزال', 120], ['أتاي', 15]]);
  assert.ok(await mockAi.run('x', { messages: [] }));
});

test('secondsToUtcMidnight', () => {
  assert.equal(secondsToUtcMidnight(Date.UTC(2026, 11, 11, 23, 0, 0)), 3600);
  assert.equal(secondsToUtcMidnight(Date.UTC(2026, 11, 11, 23, 59, 50)), 60);
});
