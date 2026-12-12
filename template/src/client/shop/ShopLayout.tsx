import { useEffect, useState, type FormEvent } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router';
import { useApp } from '../state';
import { Button, Notice, Spinner } from '../components/ui';
import { BagIcon, CheckIcon, ClockIcon, CloseIcon, MenuIcon, ReceiptIcon, SearchIcon, TagIcon, WhatsAppIcon } from '../components/icons';
import { imageUrl, money } from '../lib/format';
import { savedOrders } from '../lib/myOrders';
import { useOnline } from '../lib/install';
import { InstallButton } from './InstallApp';

export function ShopLayout() {
  const { data, loadError, reload, session } = useApp();
  const online = useOnline();

  if (loadError) {
    return (
      <main className="mx-auto grid min-h-dvh max-w-md place-items-center p-6">
        <div className="space-y-4 text-center">
          <Notice tone="error">{loadError}</Notice>
          <Button onClick={reload}>حاول مرة أخرى</Button>
        </div>
      </main>
    );
  }
  if (!data) return <Spinner />;

  return (
    <div className="flex min-h-dvh flex-col">
      {/* Computed by the server from the settings: follows the free-delivery threshold live (0 = free for all). */}
      {data.store.announcement && (
        <p className="bg-brand px-4 py-2 text-center text-[13px] font-medium text-on-brand" data-testid="announcement">{data.store.announcement}</p>
      )}
      {!online && (
        <p className="bg-ink px-4 py-2 text-center text-[13px] text-white" role="status">
          أنت غير متصل بالإنترنت. هذه آخر نسخة محفوظة من المتجر، وتحتاج اتصالاً لإتمام الطلب.
        </p>
      )}
      <Header />
      <SaleStrips />
      {session.error && (
        <div className="mx-auto w-full max-w-6xl px-4 pt-3">
          <Notice tone="error">{session.error}. يمكنك الطلب كزائر.</Notice>
        </div>
      )}
      <div className="flex-1">
        <Outlet />
      </div>
      <Footer />
      <AddedToast />
    </div>
  );
}

function Header() {
  const { data, cartCount, subtotal, session } = useApp();
  const [menuOpen, setMenuOpen] = useState(false);
  const { store, categories } = data!;
  const location = useLocation();
  useEffect(() => setMenuOpen(false), [location.pathname]);

  return (
    <header className="sticky top-0 z-30 border-b border-line bg-card">
      <div className="mx-auto flex h-16 max-w-6xl items-center gap-2 px-3 md:h-20 md:gap-6 md:px-4">
        <button onClick={() => setMenuOpen(true)} className="grid size-10 place-items-center rounded-lg hover:bg-ink/5 md:hidden" aria-label="القائمة">
          <MenuIcon />
        </button>
        <Link to="/" className="flex min-w-0 items-center gap-2.5 max-md:mx-auto">
          {store.logo ? (
            <img src={imageUrl(store.logo)} alt="" className="size-10 shrink-0 object-contain md:size-12" />
          ) : (
            <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-brand text-lg font-bold text-on-brand md:size-12">{store.name.charAt(0)}</span>
          )}
          <span className="truncate text-lg font-bold md:text-xl">{store.name}</span>
        </Link>

        <SearchBox className="hidden flex-1 md:flex" />

        <div className="flex items-center gap-1">
          <Link to="/search" className="grid size-10 place-items-center rounded-lg hover:bg-ink/5 md:hidden" aria-label="بحث">
            <SearchIcon />
          </Link>
          {(session.user || savedOrders().length > 0) && (
            <Link to="/orders" className="hidden items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium hover:bg-ink/5 md:flex">
              <ReceiptIcon width={20} height={20} /> طلباتي
            </Link>
          )}
          <Link to="/cart" className="relative flex items-center gap-2 rounded-lg p-2 hover:bg-ink/5 md:px-3" aria-label={`السلة، ${cartCount} منتجات`}>
            <BagIcon />
            {cartCount > 0 && (
              <span key={cartCount} className="pop price absolute -top-0.5 start-6 grid min-w-5 place-items-center rounded-full bg-sale px-1 text-[11px] leading-5 text-white">
                {cartCount}
              </span>
            )}
            <span className="price hidden text-sm md:inline">{money(subtotal, store.currency)}</span>
          </Link>
        </div>
      </div>

      <nav className="hidden border-t border-line md:block" aria-label="الأقسام">
        <div className="no-scrollbar mx-auto flex max-w-6xl gap-1 overflow-x-auto px-3">
          <TopLink to="/" end>
            الرئيسية
          </TopLink>
          {categories.map((cat) => (
            <TopLink key={cat.id} to={`/c/${cat.id}`}>
              {cat.name}
            </TopLink>
          ))}
        </div>
      </nav>

      {menuOpen && <MenuDrawer onClose={() => setMenuOpen(false)} />}
    </header>
  );
}

function TopLink({ to, end, children }: { to: string; end?: boolean; children: string }) {
  return (
    <NavLink
      to={to}
      end={end}
      className={({ isActive }) =>
        `shrink-0 border-b-2 px-3 py-3 text-sm font-medium transition ${isActive ? 'border-brand text-brand' : 'border-transparent text-ink/80 hover:text-ink'}`
      }
    >
      {children}
    </NavLink>
  );
}

export function SearchBox({ className = '', autoFocus }: { className?: string; autoFocus?: boolean }) {
  const navigate = useNavigate();
  const location = useLocation();
  const [q, setQ] = useState(() => new URLSearchParams(location.search).get('q') ?? '');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    navigate(`/search?q=${encodeURIComponent(q.trim())}`);
  };
  return (
    <form onSubmit={submit} role="search" className={`relative items-center ${className}`}>
      <SearchIcon className="pointer-events-none absolute start-3.5 text-muted" width={20} height={20} />
      <input
        type="search"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        autoFocus={autoFocus}
        placeholder="ابحث عن منتج"
        aria-label="ابحث عن منتج"
        className="h-11 w-full rounded-xl border border-line bg-paper ps-11 pe-4 text-[15px] focus:border-brand focus:bg-card focus:outline-none"
      />
    </form>
  );
}

function MenuDrawer({ onClose }: { onClose: () => void }) {
  const { data, session } = useApp();
  const { store, categories } = data!;
  return (
    <div className="fixed inset-0 z-50 md:hidden" role="dialog" aria-modal aria-label="القائمة">
      <button className="absolute inset-0 bg-black/40" onClick={onClose} aria-label="إغلاق القائمة" />
      <aside className="drawer-in absolute inset-y-0 start-0 flex w-[82%] max-w-80 flex-col bg-card">
        <div className="flex h-16 items-center justify-between border-b border-line px-4">
          <span className="text-lg font-bold">{store.name}</span>
          <button onClick={onClose} className="grid size-10 place-items-center rounded-lg hover:bg-ink/5" aria-label="إغلاق">
            <CloseIcon />
          </button>
        </div>
        <nav className="flex-1 overflow-y-auto p-2">
          <DrawerLink to="/">الرئيسية</DrawerLink>
          <p className="px-3 pb-1 pt-4 text-xs font-semibold text-muted">الأقسام</p>
          {categories.map((cat) => (
            <DrawerLink key={cat.id} to={`/c/${cat.id}`} image={cat.imageKey}>
              {cat.name}
            </DrawerLink>
          ))}
          <p className="px-3 pb-1 pt-4 text-xs font-semibold text-muted">حسابي</p>
          {(session.user || savedOrders().length > 0) && <DrawerLink to="/orders">طلباتي</DrawerLink>}
          <DrawerLink to="/cart">السلة</DrawerLink>
          <div className="px-3 pt-4">
            <InstallButton className="w-full py-3" label="تثبيت التطبيق على الجوال" />
          </div>
        </nav>
        {store.whatsapp && (
          <a
            href={`https://wa.me/${store.whatsapp.replace(/^\+/, '')}`}
            target="_blank"
            rel="noopener"
            className="m-3 flex items-center justify-center gap-2 rounded-xl bg-[#1FA855] py-3 font-semibold text-white"
          >
            <WhatsAppIcon /> تواصل معنا
          </a>
        )}
      </aside>
    </div>
  );
}

function DrawerLink({ to, image, children }: { to: string; image?: string | null; children: string }) {
  return (
    <Link to={to} className="flex items-center gap-3 rounded-xl px-3 py-2.5 font-medium hover:bg-ink/5">
      {image !== undefined &&
        (image ? <img src={imageUrl(image)} alt="" className="size-9 rounded-full object-cover" /> : <span className="size-9 rounded-full bg-brand/10" />)}
      {children}
    </Link>
  );
}

function Footer() {
  const { data } = useApp();
  const { store, categories } = data!;
  return (
    <footer className="mt-12 bg-secondary text-on-secondary/75">
      <div className="mx-auto grid max-w-6xl gap-8 px-4 py-10 sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <p className="text-lg font-bold text-on-secondary">{store.name}</p>
          {store.tagline && <p className="mt-2 max-w-[32ch] text-sm leading-relaxed">{store.tagline}</p>}
          <Socials socials={store.socials} />
        </div>
        <FooterList title="الأقسام" links={categories.map((c) => ({ to: `/c/${c.id}`, label: c.name }))} />
        <FooterList
          title="روابط مهمة"
          links={[
            { to: '/orders', label: 'طلباتي' },
            { to: '/cart', label: 'السلة' },
            ...(store.whatsapp ? [{ href: `https://wa.me/${store.whatsapp.replace(/^\+/, '')}`, label: 'تواصل معنا عبر واتساب' }] : []),
          ]}
        />
        <div>
          <p className="mb-3 font-semibold text-on-secondary">طرق الدفع</p>
          <div className="flex flex-wrap gap-2 text-sm">
            <span className="rounded-lg bg-white/10 px-3 py-1.5">الدفع عند الاستلام</span>
            {store.transferInfo && <span className="rounded-lg bg-white/10 px-3 py-1.5">تحويل بنكي</span>}
          </div>
        </div>
      </div>
      <p className="border-t border-white/10 py-4 text-center text-xs text-on-secondary/50">
        {store.footerText || `© ${new Date().getFullYear()} ${store.name}. جميع الحقوق محفوظة.`}
      </p>
    </footer>
  );
}

const SOCIAL_LABELS: Record<string, string> = { instagram: 'Instagram', facebook: 'Facebook', tiktok: 'TikTok', youtube: 'YouTube', telegram: 'Telegram' };

function Socials({ socials }: { socials: Record<string, string> }) {
  const links = Object.entries(socials ?? {}).filter(([key, url]) => SOCIAL_LABELS[key] && /^https:\/\//.test(url));
  if (!links.length) return null;
  return (
    <ul className="mt-4 flex flex-wrap gap-2" aria-label="حساباتنا">
      {links.map(([key, url]) => (
        <li key={key}>
          <a href={url} target="_blank" rel="noopener" dir="ltr" className="inline-block rounded-lg bg-on-secondary/10 px-3 py-1.5 text-xs font-semibold hover:bg-on-secondary/20">
            {SOCIAL_LABELS[key]}
          </a>
        </li>
      ))}
    </ul>
  );
}

/** Running timed sales (Black Friday, weekend…) with an optional live countdown. */
function SaleStrips() {
  const { data, reload } = useApp();
  const sales = data!.sales;
  // The device clock may be off: count from the server's time.
  const [skew] = useState(() => data!.serverNow - Math.floor(Date.now() / 1000));
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000) + skew);
  const needsTick = sales.some((s) => s.endsAt);
  useEffect(() => {
    if (!needsTick) return;
    const timer = setInterval(() => setNow(Math.floor(Date.now() / 1000) + skew), 1000);
    return () => clearInterval(timer);
  }, [needsTick, skew]);
  // When a sale ends while the page is open, fetch the normal prices again.
  const ended = sales.some((s) => s.endsAt && s.endsAt <= now);
  useEffect(() => {
    if (ended) reload();
  }, [ended, reload]);
  if (!sales.length) return null;
  return (
    <div className="border-b border-line bg-card">
      {sales.map((sale) => (
        <div key={sale.id} className="mx-auto flex max-w-6xl flex-wrap items-center justify-center gap-x-3 gap-y-1 px-4 py-2.5 text-sm" role="status">
          <span className="flex items-center gap-1.5 font-bold text-sale">
            <TagIcon width={18} height={18} /> {sale.name}
          </span>
          <bdi dir="ltr" className="rounded-md bg-sale px-2 py-0.5 text-xs font-bold text-white">{sale.label}</bdi>
          {sale.text && <span className="text-ink/80">{sale.text}</span>}
          {sale.endsAt && sale.endsAt > now && <Countdown seconds={sale.endsAt - now} />}
        </div>
      ))}
    </div>
  );
}

function Countdown({ seconds }: { seconds: number }) {
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  const cell = (n: number, label: string) => (
    <span className="flex items-baseline gap-0.5">
      <span className="price min-w-6 rounded bg-ink px-1 text-center text-white">{String(n).padStart(2, '0')}</span>
      <span className="text-[11px] text-muted">{label}</span>
    </span>
  );
  return (
    <span className="flex items-center gap-1.5" aria-label={`باقي ${d} يوم و ${h} ساعة و ${m} دقيقة`} data-testid="countdown">
      <ClockIcon width={16} height={16} className="text-muted" />
      <span className="text-xs text-muted">كيسالي من بعد</span>
      <span className="flex items-center gap-1">
        {d > 0 && cell(d, 'ي')}
        {cell(h, 'س')}
        {cell(m, 'د')}
        {cell(s, 'ث')}
      </span>
    </span>
  );
}

function FooterList({ title, links }: { title: string; links: { to?: string; href?: string; label: string }[] }) {
  return (
    <div>
      <p className="mb-3 font-semibold text-on-secondary">{title}</p>
      <ul className="space-y-2 text-sm">
        {links.map((link) => (
          <li key={link.label}>
            {link.href ? (
              <a href={link.href} target="_blank" rel="noopener" className="hover:text-on-secondary">
                {link.label}
              </a>
            ) : (
              <Link to={link.to!} className="hover:text-on-secondary">
                {link.label}
              </Link>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** "Added to cart" confirmation, like the slide-up note on Salla stores. */
function AddedToast() {
  const { lastAdded, data } = useApp();
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (!lastAdded) return;
    setVisible(true);
    const timer = setTimeout(() => setVisible(false), 2600);
    return () => clearTimeout(timer);
  }, [lastAdded]);
  const product = data?.products.find((p) => p.id === lastAdded?.productId);
  if (!visible || !product) return null;
  return (
    // Sits above the product page's bottom buy bar on phones.
    <div className="fixed inset-x-0 bottom-16 z-40 p-3 md:bottom-0" role="status">
      <div className="mx-auto flex max-w-md items-center gap-3 rounded-2xl bg-ink p-3 text-white shadow-2xl">
        <span className="grid size-9 shrink-0 place-items-center rounded-full bg-bean">
          <CheckIcon width={18} height={18} />
        </span>
        <span className="min-w-0 flex-1 text-sm">
          <span className="block font-semibold">تمت الإضافة إلى السلة</span>
          <span className="block truncate text-white/70">{product.name}</span>
        </span>
        <Link to="/cart" className="shrink-0 rounded-lg bg-white px-3 py-2 text-sm font-semibold text-ink">
          عرض السلة
        </Link>
      </div>
    </div>
  );
}
