"""Real BMP280 temperature and pressure readings over Raspberry Pi I2C."""
from __future__ import annotations

import struct
import time

from smbus2 import SMBus


BMP280_CHIP_ID = 0x58
BMP280_ADDRESSES = (0x76, 0x77)


class BMP280Sensor:
    """Small event-triggered BMP280 adapter using Bosch compensation formulas."""

    def __init__(self, bus_number=1, address=None, bus_factory=SMBus):
        self.bus_number = int(bus_number)
        self.bus = bus_factory(self.bus_number)
        try:
            self.address = self._find_address(address)
            calibration = self.bus.read_i2c_block_data(
                self.address, 0x88, 24
            )
            if len(calibration) != 24:
                raise RuntimeError("BMP280 returned incomplete calibration data")
            self.calibration = struct.unpack(
                "<HhhHhhhhhhhh", bytes(calibration)
            )
        except BaseException:
            self.bus.close()
            raise

    def _find_address(self, configured):
        candidates = BMP280_ADDRESSES if configured is None else (configured,)
        seen = []
        for address in candidates:
            try:
                chip_id = self.bus.read_byte_data(address, 0xD0)
            except OSError:
                continue
            seen.append((address, chip_id))
            if chip_id == BMP280_CHIP_ID:
                return address
        if seen:
            details = ", ".join(
                f"0x{address:02x}=chip 0x{chip_id:02x}"
                for address, chip_id in seen
            )
            raise RuntimeError(
                f"No BMP280 chip ID 0x58 found on I2C bus {self.bus_number}; "
                f"responding device(s): {details}"
            )
        expected = "/".join(f"0x{value:02x}" for value in candidates)
        raise RuntimeError(
            f"No BMP280 responded on I2C bus {self.bus_number} at {expected}"
        )

    @staticmethod
    def compensate(raw_temperature, raw_pressure, calibration):
        """Convert raw ADC values using the integer algorithm from the datasheet."""
        (
            t1, t2, t3, p1, p2, p3, p4, p5, p6, p7, p8, p9
        ) = calibration
        temperature_var1 = (
            (((raw_temperature >> 3) - (t1 << 1)) * t2) >> 11
        )
        temperature_var2 = (
            (((((raw_temperature >> 4) - t1) ** 2) >> 12) * t3) >> 14
        )
        fine_temperature = temperature_var1 + temperature_var2
        temperature_c = ((fine_temperature * 5 + 128) >> 8) / 100.0

        pressure_var1 = fine_temperature - 128000
        pressure_var2 = pressure_var1 * pressure_var1 * p6
        pressure_var2 += (pressure_var1 * p5) << 17
        pressure_var2 += p4 << 35
        pressure_var1 = (
            ((pressure_var1 * pressure_var1 * p3) >> 8)
            + ((pressure_var1 * p2) << 12)
        )
        pressure_var1 = (((1 << 47) + pressure_var1) * p1) >> 33
        if pressure_var1 == 0:
            raise RuntimeError("BMP280 pressure calibration would divide by zero")
        pressure = 1048576 - raw_pressure
        pressure = (((pressure << 31) - pressure_var2) * 3125) // pressure_var1
        pressure_var1 = (p9 * (pressure >> 13) * (pressure >> 13)) >> 25
        pressure_var2 = (p8 * pressure) >> 19
        pressure = ((pressure + pressure_var1 + pressure_var2) >> 8) + (p7 << 4)
        pressure_hpa = (pressure / 256.0) / 100.0
        return temperature_c, pressure_hpa

    def read(self):
        # Forced mode performs one conversion for this event, then sleeps again.
        # Temperature oversampling x2, pressure oversampling x4, forced mode.
        self.bus.write_byte_data(self.address, 0xF4, 0x4D)
        time.sleep(0.003)
        for _ in range(25):
            if not self.bus.read_byte_data(self.address, 0xF3) & 0x08:
                break
            time.sleep(0.004)
        else:
            raise TimeoutError("BMP280 conversion did not finish within 100 ms")

        raw = self.bus.read_i2c_block_data(self.address, 0xF7, 6)
        if len(raw) != 6:
            raise RuntimeError("BMP280 returned an incomplete measurement")
        raw_pressure = (raw[0] << 12) | (raw[1] << 4) | (raw[2] >> 4)
        raw_temperature = (raw[3] << 12) | (raw[4] << 4) | (raw[5] >> 4)
        temperature_c, pressure_hpa = self.compensate(
            raw_temperature, raw_pressure, self.calibration
        )
        if not -40 <= temperature_c <= 85:
            raise RuntimeError(
                f"BMP280 returned implausible temperature {temperature_c:.2f} C"
            )
        if not 300 <= pressure_hpa <= 1100:
            raise RuntimeError(
                f"BMP280 returned implausible pressure {pressure_hpa:.2f} hPa"
            )
        return {
            "temperature_c": round(temperature_c, 2),
            "pressure_hpa": round(pressure_hpa, 2),
        }

    def close(self):
        self.bus.close()


def open_environmental(config):
    """Open the configured real BMP280, or return None when it is disabled."""
    if not getattr(config, "bmp280_enabled", False):
        return None
    return BMP280Sensor(config.bmp280_bus, config.bmp280_address)
