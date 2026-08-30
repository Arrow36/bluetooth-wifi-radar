import unittest

from ble_scanner import parse_wifi_networks
from wifi_native import _channel_and_band, _decode_ssid, _parse_information_elements


class WifiParserTests(unittest.TestCase):
    def test_parses_english_netsh_network(self) -> None:
        result = parse_wifi_networks(
            """
            SSID 1 : Test Network
                Authentication : WPA2-Personal
                Encryption : CCMP
                BSSID 1 : aa:bb:cc:dd:ee:ff
                     Signal : 80%
                     Radio type : 802.11ax
                     Channel : 44
            """
        )
        network = result["wifi:AA:BB:CC:DD:EE:FF"]
        self.assertEqual(network["ssid"], "Test Network")
        self.assertEqual(network["rssi"], -60)
        self.assertEqual(network["band"], "5 GHz")

    def test_parses_hidden_chinese_netsh_network(self) -> None:
        result = parse_wifi_networks(
            """
            SSID 1 :
                身份验证 : WPA2-个人
                加密 : CCMP
                BSSID 1 : 11-22-33-44-55-66
                     信号 : 50%
                     频道 : 6
            """
        )
        network = result["wifi:11:22:33:44:55:66"]
        self.assertEqual(network["ssid"], "隐藏网络")
        self.assertEqual(network["band"], "2.4 GHz")

    def test_decodes_frequency_bands(self) -> None:
        self.assertEqual(_channel_and_band(2_437_000), (6, "2.4 GHz"))
        self.assertEqual(_channel_and_band(5_220_000), (44, "5 GHz"))
        self.assertEqual(_channel_and_band(5_955_000), (1, "6 GHz"))

    def test_information_element_parser_marks_truncation(self) -> None:
        elements = _parse_information_elements(bytes([0, 5, 65, 66]))
        self.assertEqual(len(elements), 1)
        self.assertTrue(elements[0]["truncated"])

    def test_empty_ssid_is_named_hidden_network(self) -> None:
        self.assertEqual(_decode_ssid(b""), "隐藏网络")


if __name__ == "__main__":
    unittest.main()
