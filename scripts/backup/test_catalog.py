"""Bounded, read-only file index queries and idempotent backup receipt indexing."""

import datetime as dt
import concurrent.futures
import json
import os
from pathlib import Path
import tempfile
import threading
import unittest
from unittest import mock

import catalog
from runner import Config


def snapshot(number=1, kind="application", **overrides):
    result = {
        "id": f"{number:064x}", "hostname": "newapi", "time": "2026-11-17T06:00:00Z",
        "tags": ["new-api", catalog.LOG_ROLE if kind == "logs" else catalog.APP_ROLE],
        "paths": ["/source/logs"] if kind == "logs" else ["/source", "/state/job-test"],
        "summary": {"backup_start": "2026-11-17T06:00:00Z", "backup_end": "2026-11-17T06:01:00Z",
                    "total_files_processed": 4, "total_bytes_processed": 2048, "data_added_packed": 1024},
    }
    result.update(overrides)
    return result


class CatalogTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)
        self.config = Config({"BACKUP_STATE_DIR": str(self.root / "state"), "BACKUP_CACHE_DIR": str(self.root / "cache"),
                              "BACKUP_SOURCE_DIR": str(self.root / "source")})
        self.range = {"from": "2026-11-17T00:00:00Z", "to": "2026-11-18T23:59:59Z"}

    def seed(self, records):
        for item in records:
            catalog.record(self.config, item)

    def test_record_is_idempotent_and_exact_lookup_uses_hardlink(self):
        raw = snapshot()
        item = catalog.record(self.config, raw)
        catalog.record(self.config, raw)
        index = catalog.index_root(self.config)
        hour_files = list((index / "application").rglob("*.json"))
        self.assertEqual(len(hour_files), 1)
        direct = index / "ids" / raw["id"][:2] / (raw["id"] + ".json")
        self.assertEqual(hour_files[0].stat().st_ino, direct.stat().st_ino)
        self.assertEqual(catalog.detail(self.config, raw["id"])["total_bytes"], item["total_bytes"])
        raw["summary"]["total_bytes_processed"] = 4096
        catalog.record(self.config, raw)
        self.assertEqual(catalog.detail(self.config, raw["id"])["total_bytes"], 4096)

    def test_concurrent_import_and_backup_of_same_receipt_both_complete(self):
        both_ready = threading.Barrier(2)
        real_link = os.link

        def simultaneous_link(source, target):
            both_ready.wait(timeout=5)
            return real_link(source, target)

        with mock.patch("catalog.os.link", side_effect=simultaneous_link), concurrent.futures.ThreadPoolExecutor(max_workers=2) as executor:
            futures = [executor.submit(catalog.record, self.config, snapshot()) for _ in range(2)]
            for future in futures:
                self.assertEqual(future.result(timeout=10)["id"], snapshot()["id"])
        self.assertEqual(catalog.query(self.config, self.range)["total"], 1)
        self.assertIsNotNone(catalog.detail(self.config, snapshot()["id"]))

    def test_query_never_reads_unselected_years_or_backup_types(self):
        self.seed([snapshot(1), snapshot(2, "logs"), snapshot(3, time="2020-01-01T00:00:00Z")])
        original = catalog.read_entry
        with mock.patch("catalog.read_entry", wraps=original) as read:
            result = catalog.query(self.config, {**self.range, "kind": "logs"})
        self.assertEqual(result["total"], 1)
        self.assertEqual(read.call_count, 1)
        self.assertIn("logs", read.call_args.args[1].parts)

    def test_complete_id_bypasses_range_without_directory_enumeration(self):
        old = snapshot(1, time="2020-01-01T00:00:00Z")
        self.seed([old])
        with mock.patch("pathlib.Path.iterdir", side_effect=AssertionError("must not enumerate")):
            result = catalog.query(self.config, {"q": old["id"], **self.range})
        self.assertEqual(result["total"], 1)
        self.assertEqual(result["catalog"]["scope"], "exact")
        self.assertIsNone(result["range_from"])
        self.assertIn(old["id"], catalog.detail(self.config, old["id"])["restore_command"])

    def test_verified_remote_exact_result_does_not_need_or_write_local_index(self):
        item = catalog.normalize_snapshot(snapshot(), self.config)
        result = catalog.query(self.config, {"q": item["id"]}, direct_item=item)
        self.assertEqual(result["total"], 1)
        self.assertEqual(result["items"][0]["id"], item["id"])
        self.assertFalse(catalog.index_root(self.config).exists())

    def test_narrowing_minutes_skips_outside_metadata_before_candidate_limit(self):
        self.seed([snapshot(1, time="2026-11-17T06:01:00Z"), snapshot(2, time="2026-11-17T06:59:00Z")])
        with mock.patch("catalog.MAX_CANDIDATES", 1):
            result = catalog.query(self.config, {"from": "2026-11-17T06:59:00Z", "to": "2026-11-17T06:59:59Z"})
        self.assertEqual(result["total"], 1)

    def test_combined_filters_sorting_and_pagination(self):
        records = [snapshot(1), snapshot(2, "logs"), snapshot(3, "logs", time="2026-11-18T06:00:00Z")]
        records[2]["summary"]["total_bytes_processed"] = 4096
        self.seed(records)
        result = catalog.query(self.config, {**self.range, "kind": "logs", "tag": catalog.LOG_ROLE, "host": "newapi",
                                            "path": "logs", "q": "source", "min_bytes": "2000", "max_bytes": "5000",
                                            "min_duration": "60", "max_duration": "60", "sort": "size", "order": "asc",
                                            "page": "2", "page_size": "1"})
        self.assertEqual(result["total"], 2)
        self.assertEqual(result["pages"], 2)
        self.assertEqual([item["id"] for item in result["items"]], [f"{3:064x}"])
        self.assertEqual(result["catalog"]["total"], 2)
        self.assertEqual(result["catalog"]["logs_count"], 2)
        self.assertNotIn("excludes", result["items"][0])

    def test_log_node_is_indexed_and_filterable(self):
        first = snapshot(1, "logs", tags=["new-api", catalog.LOG_ROLE, catalog.LOG_NODE_PREFIX + "primary-1"])
        second = snapshot(2, "logs", tags=["new-api", catalog.LOG_ROLE, catalog.LOG_NODE_PREFIX + "replica-1"])
        self.seed([first, second])
        result = catalog.query(self.config, {**self.range, "kind": "logs", "node": "replica-1"})
        self.assertEqual(result["total"], 1)
        self.assertEqual(result["items"][0]["node_id"], "replica-1")
        self.assertEqual(result["facets"]["nodes"], ["primary-1", "replica-1"])

    def test_application_origin_is_filterable_without_restricting_deployment_restore(self):
        raw = snapshot(1, tags=["new-api", catalog.APP_ROLE, catalog.NODE_PREFIX + "former-writer"])
        self.seed([raw, snapshot(2)])
        result = catalog.query(self.config, {**self.range, "node": "former-writer"})
        self.assertEqual([item["id"] for item in result["items"]], [raw["id"]])
        self.assertEqual(result["items"][0]["node_id"], "former-writer")
        detail = catalog.detail(self.config, raw["id"])
        self.assertTrue(detail["restore_available"])
        self.assertIn("restore-files", detail["restore_command"])
        self.assertIsNone(catalog.detail(self.config, f"{2:064x}")["node_id"])

    def test_origin_node_tags_must_be_unique_valid_and_match_log_identity(self):
        cases = [
            [catalog.APP_ROLE, catalog.NODE_PREFIX + "primary-1", catalog.NODE_PREFIX + "primary-1"],
            [catalog.APP_ROLE, catalog.NODE_PREFIX + "../invalid"],
            [catalog.APP_ROLE, catalog.LOG_NODE_PREFIX + "primary-1"],
            [catalog.LOG_ROLE, catalog.NODE_PREFIX + "primary-1"],
            [catalog.LOG_ROLE, catalog.LOG_NODE_PREFIX + "primary-1", catalog.NODE_PREFIX + "replica-1"],
        ]
        for tags in cases:
            with self.subTest(tags=tags):
                self.assertIsNone(catalog.normalize_snapshot(snapshot(tags=["new-api", *tags]), self.config))
        matching = snapshot(kind="logs", tags=["new-api", catalog.LOG_ROLE,
            catalog.LOG_NODE_PREFIX + "primary-1", catalog.NODE_PREFIX + "primary-1"])
        self.assertEqual(catalog.normalize_snapshot(matching, self.config)["node_id"], "primary-1")

    def test_local_log_restore_command_uses_configured_node_without_override(self):
        self.config = Config({**self.config.env, "BACKUP_NODE_ID": "primary-1"})
        raw = snapshot(1, "logs", tags=["new-api", catalog.LOG_ROLE, catalog.LOG_NODE_PREFIX + "primary-1"])
        catalog.record(self.config, raw)
        detail = catalog.detail(self.config, raw["id"])
        self.assertTrue(detail["restore_available"])
        self.assertIn("restore-logs " + raw["id"], detail["restore_command"])
        self.assertNotIn("--node", detail["restore_command"])

    def test_other_node_log_is_visible_without_an_automatic_restore_override(self):
        raw = snapshot(1, "logs", tags=["new-api", catalog.LOG_ROLE, catalog.LOG_NODE_PREFIX + "replica-1"])
        catalog.record(self.config, raw)
        detail = catalog.detail(self.config, raw["id"])
        self.assertEqual(detail["node_id"], "replica-1")
        self.assertFalse(detail["restore_available"])
        self.assertEqual(detail["restore_command"], "")
        self.assertIn("another node", detail["restore_reason"])

    def test_log_restore_without_source_node_is_withheld(self):
        raw = snapshot(1, "logs")
        catalog.record(self.config, raw)
        detail = catalog.detail(self.config, raw["id"])
        self.assertFalse(detail["restore_available"])
        self.assertEqual(detail["restore_command"], "")
        self.assertIn("no source node", detail["restore_reason"])

    def test_logs_only_node_cannot_generate_application_restore_command(self):
        raw = snapshot(1)
        catalog.record(self.config, raw)
        logs_only = Config({**self.config.env, "BACKUP_MODE": "logs-only"})
        detail = catalog.detail(logs_only, raw["id"])
        self.assertFalse(detail["restore_available"])
        self.assertEqual(detail["restore_command"], "")
        self.assertIn("recovery node", detail["restore_reason"])

    def test_invalid_or_excessive_queries_fail_without_partial_results(self):
        for params in ({"page_size": "101"}, {"page": "0"}, {"from": "2026-11-17"},
                       {"from": "2020-01-01T00:00:00Z", "to": "2026-01-01T00:00:00Z"},
                       {"min_bytes": "4", "max_bytes": "3"}, {"sort": "$(whoami)"}, {"command": "forget"}):
            with self.subTest(params=params), self.assertRaises(catalog.CatalogError):
                catalog.query(self.config, params)
        self.seed([snapshot(1), snapshot(2)])
        with mock.patch("catalog.MAX_CANDIDATES", 1), self.assertRaisesRegex(catalog.CatalogError, "Too many snapshots"):
            catalog.query(self.config, self.range)
        with mock.patch("catalog.MAX_READ_BYTES", 10), self.assertRaisesRegex(catalog.CatalogError, "metadata in this range is too large"):
            catalog.query(self.config, self.range)

    def test_foreign_or_malformed_receipts_cannot_create_recovery_commands(self):
        for raw in (snapshot(1, hostname="another"), snapshot(2, id="$(touch /tmp/owned)"),
                    snapshot(3, tags=["new-api", catalog.APP_ROLE, catalog.LOG_ROLE]), snapshot(4, time="invalid")):
            self.assertIsNone(catalog.record(self.config, raw))
        self.assertIsNone(catalog.detail(self.config, "$(touch /tmp/owned)"))
        self.assertFalse(catalog.index_root(self.config).exists())

    def test_query_is_read_only_and_other_repository_index_is_isolated(self):
        self.seed([snapshot(1)])
        before = {path: (path.read_bytes(), path.stat().st_mtime_ns) for path in self.root.rglob("*") if path.is_file()}
        catalog.query(self.config, self.range)
        catalog.detail(self.config, f"{1:064x}")
        after = {path: (path.read_bytes(), path.stat().st_mtime_ns) for path in self.root.rglob("*") if path.is_file()}
        self.assertEqual(before, after)
        other = Config({**self.config.env, "BACKUP_REPOSITORY": "/another/repository"})
        self.assertEqual(catalog.query(other, self.range)["total"], 0)
        self.assertIsNone(catalog.detail(other, f"{1:064x}"))

    def test_catalog_scope_is_shared_across_nodes_and_modes(self):
        replica = Config({**self.config.env, "BACKUP_MODE": "logs-only", "BACKUP_NODE_ID": "replica-1"})
        self.assertEqual(catalog.catalog_identity(self.config), catalog.catalog_identity(replica))
        self.assertEqual(catalog.index_root(self.config), catalog.index_root(replica))
        self.assertNotEqual(self.config.identity(), replica.identity())

        other_deployment = Config({**self.config.env, "BACKUP_HOST": "other-deployment"})
        self.assertNotEqual(catalog.catalog_identity(self.config), catalog.catalog_identity(other_deployment))

    def test_retention_removal_deletes_both_links_and_is_idempotent(self):
        self.seed([snapshot(1), snapshot(2, "logs")])
        self.assertTrue(catalog.remove(self.config, f"{1:064x}"))
        self.assertFalse(catalog.remove(self.config, f"{1:064x}"))
        self.assertIsNone(catalog.detail(self.config, f"{1:064x}"))
        self.assertEqual(catalog.query(self.config, self.range)["total"], 1)
        self.assertIsNotNone(catalog.detail(self.config, f"{2:064x}"))

    def test_coverage_is_explicit_and_preserved_on_new_backups(self):
        self.assertEqual(catalog.metadata(self.config)["coverage"], "partial")
        self.seed([snapshot(1)])
        catalog.mark_import_complete(self.config)
        self.seed([snapshot(2)])
        self.assertEqual(catalog.metadata(self.config)["coverage"], "complete")
        self.assertIsNotNone(catalog.metadata(self.config)["imported_at"])
        catalog.mark_partial(self.config)
        self.assertEqual(catalog.metadata(self.config)["coverage"], "partial")
        self.assertIsNone(catalog.metadata(self.config)["total"])

    def test_corrupt_entries_fail_explicitly_instead_of_hiding_missing_backups(self):
        item = catalog.record(self.config, snapshot())
        path = catalog.entry_path(self.config, item)
        path.write_text("not-json")
        with self.assertRaisesRegex(catalog.CatalogError, "index is damaged"):
            catalog.query(self.config, self.range)


if __name__ == "__main__":
    unittest.main()
