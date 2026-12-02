"""Offline tests for the small BMP280 I2C adapter."""
import struct
import unittest

from src.environmental import BMP280Sensor


CALIBRATION = (
    27504, 26435, -1000,
    36477, -10685, 3024, 2855, 140, -7, 15500, -14600, 6000,
)


class FakeBus:
    def __init__(self, chip_id=0x58):
        self.chip_id = chip_id
        self.closed = False
        self.writes = []

    def read_byte_data(self, address, register):
        if register == 0xD0:
            return self.chip_id
        if register == 0xF3:
            return 0
        raise AssertionError(f"unexpected register 0x{register:02x}")

    def read_i2c_block_data(self, address, register, length):
        if register == 0x88:
            return list(struct.pack("<HhhHhhhhhhhh", *CALIBRATION))
        if register == 0xF7:
            pressure, temperature = 415148, 519888
            return [
                pressure >> 12,
                (pressure >> 4) & 0xFF,
                (pressure & 0x0F) << 4,
                temperature >> 12,
                (temperature >> 4) & 0xFF,
                (temperature & 0x0F) << 4,
            ]
        raise AssertionError(f"unexpected block register 0x{register:02x}")

    def write_byte_data(self, address, register, value):
        self.writes.append((address, register, value))

    def close(self):
        self.closed = True


class BMP280Tests(unittest.TestCase):
    def test_datasheet_compensation_example(self):
        temperature, pressure = BMP280Sensor.compensate(
            519888, 415148, CALIBRATION
        )
        self.assertAlmostEqual(temperature, 25.08, places=2)
        self.assertAlmostEqual(pressure, 1006.53, places=2)

    def test_real_adapter_shape_uses_forced_conversion(self):
        bus = FakeBus()
        sensor = BMP280Sensor(1, None, bus_factory=lambda number: bus)
        try:
            self.assertEqual(sensor.address, 0x76)
            self.assertEqual(
                sensor.read(),
                {"temperature_c": 25.08, "pressure_hpa": 1006.53},
            )
            self.assertEqual(bus.writes, [(0x76, 0xF4, 0x4D)])
        finally:
            sensor.close()
        self.assertTrue(bus.closed)

    def test_wrong_chip_id_fails_without_fake_readings(self):
        bus = FakeBus(chip_id=0x60)
        with self.assertRaisesRegex(RuntimeError, "chip 0x60"):
            BMP280Sensor(1, 0x76, bus_factory=lambda number: bus)
        self.assertTrue(bus.closed)


if __name__ == "__main__":
    unittest.main()
