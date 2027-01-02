"""python -B -m unittest test_display_zh"""
import json
from pathlib import Path
import sqlite3
import unittest
from unittest.mock import patch

import display_zh as zh


class DisplayTest(unittest.TestCase):
    def setUp(self):
        db = self.db = sqlite3.connect(":memory:")
        self.addCleanup(db.close)
        db.executescript(Path(__file__).with_name("schema.sql").read_text(encoding="utf8"))
        db.executescript("""
            PRAGMA foreign_keys=ON;
            ATTACH ':memory:' AS src;
            CREATE TABLE src.usage(source,external,status,rank,zh,PRIMARY KEY(source,external));
            CREATE TABLE src.candidate(part,source,external,identity,rank,label);
            CREATE INDEX exact_lookup ON name_index(lookup,taxon_id);
        """)
        for tid, rank, latin, label in [
            ("w", "species", "Canis lupus", "狼、灰狼"),
            ("r", "subspecies", "Oryza sativa subsp. indica", "籼稻"),
            ("g", "genus", "Canis", ""),
            ("x", "species", "A b", "中文名称"),
            ("y", "species", "C d", ""),
        ]:
            db.execute("INSERT INTO concept VALUES(?,?,?)", (tid, zh.CN, tid))
            db.execute("INSERT INTO taxon VALUES(?, 'Animalia', ?, ?, '', NULL, ?, 0, 'candidate')",
                       (tid, rank, latin, tid if rank == "species" else None))
            db.execute("INSERT INTO alignment VALUES(?,?,?,'exact')", (zh.CN, tid, tid))
            db.execute("INSERT INTO name_index VALUES(?,?,?,'scientific',?,?)",
                       (latin.lower(), latin, tid, zh.CN, tid))
            db.execute("INSERT INTO src.usage VALUES(?,?,'accepted',?,?)", (zh.CN, tid, rank, label))
        db.executemany("INSERT INTO src.candidate VALUES(?,?,?,?,'species',?)", [
            ("A", zh.CN, "w", "D", "家犬"), ("B", zh.CN, "x", "O", "全球评分提示"),
            ("C", zh.CN, "y", "O", "English name 异名 A b")])
        db.execute("INSERT INTO src.usage VALUES(?, 'amb','accepted','species','误配')", (zh.CN,))
        db.execute("INSERT INTO alignment VALUES(?, 'amb',NULL,'conflict')", (zh.CN,))
        db.execute("INSERT INTO alternative VALUES(?, 'amb','w','conflict')", (zh.CN,))
        db.commit()
        for key, data in [("archive_names", []),
                          ("higher_names", [("canis", "Canis", "genus", "Animalia", "犬属", "g"),
                                            ("canis", "Canis", "genus", "Plantae", "假属", "p")])]:
            self.enterContext(patch.object(zh, key, return_value=data))

    def test_names(self):
        self.db.execute("INSERT INTO name_index VALUES('中文名称','中文名称','x','vernacular',?,'x')",
                        (zh.CN,))
        stats = zh.build(self.db)
        json.dumps(stats)
        self.assertEqual((stats["ordinary"], stats["domestic"]), (3, 1))
        self.assertEqual(self.db.execute("""SELECT taxon_id,identity,label FROM display_zh_name
                         ORDER BY taxon_id,identity,priority""").fetchall(),
                         [("g", "O", "犬属"), ("r", "O", "籼稻"), ("w", "D", "家犬"),
                          ("w", "O", "狼"), ("w", "O", "灰狼")])
        self.assertEqual(self.db.execute("SELECT taxon_id,role FROM name_index WHERE lookup='灰狼'")
                         .fetchall(), [("w", "vernacular")])
        self.assertEqual(self.db.execute("PRAGMA foreign_key_check").fetchall(), [])
        self.assertIsNone(self.db.execute("SELECT 1 FROM name_index WHERE lookup='中文名称'").fetchone())

    def test_rollback(self):
        self.db.execute("INSERT INTO snapshot VALUES('test','uncommitted')")
        zh.build(self.db)
        self.assertTrue(self.db.in_transaction)
        self.db.rollback()
        for table in ("snapshot", "sqlite_master WHERE name='display_zh_name'",
                      "name_index WHERE role='vernacular'"):
            self.assertEqual(self.db.execute("SELECT count(*) FROM " + table).fetchone()[0], 0)

    def test_filter(self):
        for value in ("", "Canis lupus", "WOLF 狼", "&#x0000E056;", "分布于我国南方",
                      "未命名", "中文名称", "黑(虫责)", "无", "狼\ue2cc", "莲瓣兰(原变种)", "黑林鸽指名亚种"):
            self.assertEqual(list(zh.labels(value, "species", "O")), [], value)
        self.assertEqual(list(zh.labels("莲瓣兰(原变种)", "variety", "O")), ["莲瓣兰（原变种）"])
        self.assertEqual(list(zh.labels("家鹅（鸿雁系）", "species", "D")), ["家鹅（鸿雁系）"])


if __name__ == "__main__":
    unittest.main()
