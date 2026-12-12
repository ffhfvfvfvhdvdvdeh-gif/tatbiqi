"""python3 -m unittest tests/test_import_menu.py  (no Docling needed: tests the offline parser and SQL)."""
import importlib.util, unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("import_menu", HERE.parent / "tools" / "import_menu.py")
im = importlib.util.module_from_spec(spec); spec.loader.exec_module(im)


class ImportMenuTest(unittest.TestCase):
    def test_fixture_same_as_typescript(self):
        products = im.parse_menu_text((HERE / "fixtures" / "menu_sample.ocr.txt").read_text(encoding="utf-8"))
        self.assertEqual(len(products), 9)
        self.assertEqual(sum(1 for p in products if p.get("review")), 2)
        priced = {p["name"]: p["price"] for p in products if not p.get("review")}
        self.assertEqual(priced["كعب الغزال"], 120)
        self.assertEqual(priced["عصير البرتقال"], 20)

    def test_sql_skips_unreadable_prices_and_escapes_quotes(self):
        sql = im.to_sql([{"name": "Jus d'orange", "price": 20, "description": "", "category": "Boissons"},
                         {"name": "X?", "price": 0, "description": "", "category": "Boissons", "review": True}])
        self.assertIn("'Jus d''orange'", sql)
        self.assertIn("SKIPPED", sql)
        self.assertEqual(sql.count("INSERT INTO products"), 1)

    def test_prices(self):
        self.assertEqual(im.extract_price("Ghriba 75 DH")[0], 75)
        self.assertEqual(im.extract_price(im.normalize("غريبة ٧٥ درهم"))[0], 75)
        self.assertEqual(im.extract_price("Briouates 95,00 MAD")[0], 95)


if __name__ == "__main__":
    unittest.main()
