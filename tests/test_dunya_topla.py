"""Synthetic, reduced wire-format fixtures. No network calls."""
import json
import sys
import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "araclar"))
import dunya_topla as d

NOW = datetime(2027, 2, 1, tzinfo=timezone.utc)
CSV = {
    "cpi": "FREQ,REF_AREA,UNIT_MEASURE,TIME_PERIOD,OBS_VALUE,OBS_STATUS\nM,CA,628,2005-01,88.5,A\n",
    "housing": "FREQ,REF_AREA,VALUE,UNIT_MEASURE,TIME_PERIOD,OBS_VALUE\nQ,CA,N,628,2003-Q1,75\n",
    "fx": "FREQ,REF_AREA,CURRENCY,COLLECTION,UNIT_MULT,DECIMALS,TIME_PERIOD,OBS_VALUE,OBS_STATUS\nM,CA,CAD,A,0,4,2026-12,1.4201,A\n",
    "policy": "FREQ,REF_AREA,TIME_PERIOD,OBS_VALUE,UNIT_MEASURE,UNIT_MULT\nM,CA,2026-12,3.25,368,0\n",
    "daily": "FREQ,REF_AREA,TIME_PERIOD,OBS_VALUE,UNIT_MEASURE,UNIT_MULT\nD,XM,2027-01-28,-0.1,368,0\n",
}
XML = """<m:Structure xmlns:m="http://www.sdmx.org/resources/sdmxml/schemas/v2_1/message"
 xmlns:s="http://www.sdmx.org/resources/sdmxml/schemas/v2_1/structure">
 <m:Structures><s:Dataflows>
 <s:Dataflow agencyID="OECD.ECO.MAD" id="DSD_EO@DF_EO" version="1.9"/>
 <s:Dataflow agencyID="OECD.ECO.MAD" id="DSD_EO@DF_EO" version="1.10"/>
 </s:Dataflows></m:Structures></m:Structure>"""
EO = ("STRUCTURE,STRUCTURE_ID,ACTION,REF_AREA,MEASURE,FREQ,TIME_PERIOD,OBS_VALUE\n"
      "dataflow,OECD.ECO.MAD:DSD_EO@DF_EO(1.10),I,CAN,IRCB,")
SAMPLES = {
    **CSV, "metadata": XML,
    "PCPIPCH": '{"values":{"PCPIPCH":{"CAN":{"2026":3,"2027":2.5,"2031":2}}},"api":{}}',
    "NGDPD": '{"values":{"NGDPD":{"CAN":{"2025":1800,"2026":1900,"2031":2300}}},"api":{}}',
    "IRCB_A": EO + "A,2028,3.1\n",
    "IRCB_Q": EO + "Q,2028-Q3,2.9\n",
    "cpi2": "REF_AREA,FREQ,METHODOLOGY,MEASURE,UNIT_MEASURE,UNIT_MULT,TIME_PERIOD,OBS_VALUE\nCAN,M,N,CPI,IX,0,2026-11,130.1\nEA,M,HICP,CPI,IX,0,2026-11,128\n",
    "fx2": "REF_AREA,FREQ,METHODOLOGY,MEASURE,UNIT_MEASURE,UNIT_MULT,TIME_PERIOD,OBS_VALUE\nEA20,M,N,CC,XDC_USD,0,2026-11,0.86\n",
    "rate2": "REF_AREA,FREQ,METHODOLOGY,MEASURE,UNIT_MEASURE,UNIT_MULT,TIME_PERIOD,OBS_VALUE\nCAN,M,N,IRSTCI,PA,0,2026-11,NaN\nCAN,M,N,IRSTCI,PA,0,2026-10,3.1\n",
}


def mock_get(**changes):
    fixtures = {**SAMPLES, **changes}

    def get(url, accept=None):
        if url.startswith(d.BIS):
            key = next(k for k, (flow, f, *_) in d.FILES.items() if f"/{flow}/1.0/{f}." in url)
        elif url.startswith(d.IMF):
            key = url[len(d.IMF):].split("/")[0]
        elif "DF_G20_PRICES" in url:
            key = "cpi2"
        elif "DF_FINMARK" in url:
            key = "fx2" if ".CC." in url else "rate2"
        elif "/dataflow/" in url:
            key = "metadata"
        else:
            assert ",1.10/" in url
            key = "IRCB_" + url.split(".IRCB.")[1][0]
        answer = fixtures[key]
        if isinstance(answer, Exception):
            raise answer
        return answer
    return get


class CollectorTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name) / "veri/dunya.json"
        self.net = patch("urllib.request.urlopen", side_effect=AssertionError("network"))
        self.net.start()
        self.addCleanup(self.net.stop)

    def collect(self, **changes):
        return d.run(self.path, mock_get(**changes), NOW)

    def test_all_formats(self):
        out = self.collect()
        self.assertTrue(all(s["ok"] for s in out["status"].values()), out["status"])
        self.assertEqual(len(out["currencies"]), 20)
        self.assertEqual(out["observed"]["daily"]["DEU"], ["2027-01-28", -0.1])
        self.assertEqual(out["observed"]["daily"]["EUR"], out["observed"]["daily"]["ITA"])
        self.assertNotIn("USA", out["observed"]["fx"])
        self.assertEqual(out["observed"]["housing"]["CAN"], {"2003-Q1": 75})
        self.assertEqual(out["outlook"]["PCPIPCH"]["CAN"], {"2027": 2.5, "2031": 2})
        self.assertEqual(out["ranking"]["NGDPD"]["CAN"], ["2026", 1900])
        self.assertEqual(out["outlook"]["IRCB_Q"]["CAN"], {"2028-Q3": 2.9})
        self.assertEqual(out["observed"]["fx2"]["ITA"], {"2026-11": 0.86})
        self.assertEqual(out["observed"]["rate2"]["CAN"], {"2026-10": 3.1})
        self.assertEqual(out["observed"]["cpi2"]["EUR"], {"2026-11": 128})
        self.assertEqual(out["status"]["IRCB_A"]["version"], "1.10")
        self.assertEqual(json.loads(self.path.read_text("utf8")), out)

    def test_reject_bad_batches(self):
        before = self.collect()
        out = self.collect(
            cpi=CSV["cpi"].replace("628,", "999,"),
            fx=CSV["fx"].replace("CAD", "XYZ"),
            daily=CSV["daily"].replace("368", "999"),
            policy=CSV["policy"].replace("CA,", "ZZ,"),
            housing=CSV["housing"].replace(",N,", ",R,"),
            PCPIPCH='{"values":{"PCPIPCH":{"CAN":{"2027":null}}}}',
            NGDPD='{"values":{"NGDPD":{"XXX":{"2026":1}}}}',
            IRCB_A=EO + "A,2028,NaN\n", IRCB_Q="", cpi2="", fx2=SAMPLES["fx2"].replace("XDC_USD", "XX"), rate2="x\n1")
        for key, state in out["status"].items():
            self.assertFalse(state["ok"], key)
            self.assertTrue(state["error"])
            self.assertEqual(state["date"], before["status"][key]["date"])
        for group in ("ranking", "observed", "outlook"):
            self.assertEqual(out[group], before[group])

    def test_partial_failure(self):
        old = self.collect()
        out = self.collect(policy=TimeoutError("timeout"), IRCB_A="",
                           fx=CSV["fx"].replace("1.4201", "1.44"))
        self.assertEqual(out["observed"]["policy"], old["observed"]["policy"])
        self.assertEqual(out["observed"]["fx"]["CAN"]["2026-12"], 1.44)
        self.assertTrue(out["status"]["IRCB_Q"]["ok"])
        self.assertFalse(out["status"]["IRCB_A"]["ok"])

    def test_missing_metadata(self):
        out = self.collect(metadata="<empty/>")
        self.assertIsNone(out["status"]["IRCB_Q"]["date"])
        self.assertFalse(out["status"]["IRCB_A"]["ok"])
        self.assertTrue(out["status"]["NGDPD"]["ok"])

    def test_retries(self):
        with patch("urllib.request.urlopen", side_effect=TimeoutError()) as m, patch("time.sleep"):
            with self.assertRaises(TimeoutError):
                d.fetch("https://example.invalid/")
            self.assertEqual(m.call_count, 3)
            self.assertTrue(m.call_args.kwargs["context"].check_hostname)
            self.assertGreater(m.call_args.kwargs["timeout"], 0)

    def test_bad_history(self):
        self.collect()
        for bad in ["", " ", "NaN", "inf", "oops", "0"]:
            out = self.collect(cpi=CSV["cpi"].replace("88.5", bad))
            self.assertFalse(out["status"]["cpi"]["ok"])
        self.assertTrue(self.collect(cpi=CSV["cpi"].replace("2005", "2006"))["status"]["cpi"]["ok"])
        out = self.collect()
        self.assertFalse(out["status"]["cpi"]["ok"])

    def test_atomic(self):
        self.collect()
        old = self.path.read_bytes()
        with patch("os.replace", side_effect=OSError("failure")), self.assertRaises(OSError):
            self.collect(cpi="")
        self.assertEqual(old, self.path.read_bytes())
        self.assertEqual(list(self.path.parent.iterdir()), [self.path])


if __name__ == "__main__":
    unittest.main()
