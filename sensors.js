// Sensor registry for Civic Scanner. Add new readings here (e.g. Honda
// transmission mode 22 commands); the dashboard and poller pick them up.
/* ======================================================================
   SENSOR REGISTRY. Add new data here; the UI and poller pick it up.
   Each sensor:
     key     unique id
     name    label on the tile
     cmd     ELM327 command, e.g. "010C" (mode 01 PID 0C) or "221E23" (mode 22)
     header  optional CAN header to address one ECU, e.g. "7E1" for the TCM.
             Omitted = default broadcast header 7DF.
     every   poll every N cycles (1 = fastest)
     unit    {us, metric} display units
     decode  (bytes[], metric:boolean) => number. bytes are the data bytes
             after the response's mode+PID echo.
     raw     true = decode receives the raw response string (AT commands)
     tile    false = don't draw a tile (used by the gauge)
   ====================================================================== */
const F = c => c * 9 / 5 + 32;
const MODULES = [
  { id: 'engine', title: 'Engine', target: 'tiles', sensors: [
    { key: 'rpm', name: 'Engine speed', cmd: '010C', every: 1, tile: false, unit: { us: 'rpm', metric: 'rpm' }, decode: b => (b[0] * 256 + b[1]) / 4 },
    { key: 'speed', name: 'Speed', cmd: '010D', every: 1, tile: false, unit: { us: 'mph', metric: 'km/h' }, decode: (b, m) => m ? b[0] : b[0] * 0.621371 },
    { key: 'coolant', name: 'Coolant temp', cmd: '0105', every: 5, unit: { us: '°F', metric: '°C' }, decode: (b, m) => m ? b[0] - 40 : F(b[0] - 40), hot: v => v > 230 },
    { key: 'iat', name: 'Intake air temp', cmd: '010F', every: 8, unit: { us: '°F', metric: '°C' }, decode: (b, m) => m ? b[0] - 40 : F(b[0] - 40) },
    { key: 'load', name: 'Engine load', cmd: '0104', every: 2, unit: { us: '%', metric: '%' }, decode: b => b[0] * 100 / 255 },
    { key: 'throttle', name: 'Throttle', cmd: '0111', every: 2, unit: { us: '%', metric: '%' }, decode: b => b[0] * 100 / 255 },
    { key: 'timing', name: 'Timing advance', cmd: '010E', every: 3, unit: { us: '°', metric: '°' }, decode: b => b[0] / 2 - 64, dp: 1 },
    { key: 'maf', name: 'Air flow (MAF)', cmd: '0110', every: 3, unit: { us: 'g/s', metric: 'g/s' }, decode: b => (b[0] * 256 + b[1]) / 100, dp: 1 },
    { key: 'fuel', name: 'Fuel level', cmd: '012F', every: 20, unit: { us: '%', metric: '%' }, decode: b => b[0] * 100 / 255 },
    { key: 'volts', name: 'Battery', cmd: 'ATRV', raw: true, every: 10, unit: { us: 'V', metric: 'V' }, decode: s => parseFloat(s), dp: 1, hot: v => v < 11.8 },
  ]},
  { id: 'transmission', title: 'Transmission', target: 'transTiles',
    note: 'No transmission sensors are set up yet. Honda reads these from the transmission module with manufacturer-specific (mode 22) commands. Add each one to the transmission list in the code with header "7E1"; the console below lets you test commands first.',
    sensors: [
      // Derived value, no extra request: engine rpm per unit of road speed. A sudden rise at steady speed can point to slip.
      { key: 'rpmPerSpeed', name: 'RPM per mph', derived: v => (v.speed > 5 && v.rpm) ? v.rpm / v.speed : null, unit: { us: '', metric: '' }, nameMetric: 'RPM per km/h' },
      // Example of a mode 22 entry once you know the command for your car:
      // { key: 'atf', name: 'Fluid temp', cmd: '22XXXX', header: '7E1', every: 10, unit: { us: '°F', metric: '°C' }, decode: (b, m) => ... },
    ]},
  { id: 'tires', title: 'Tires', target: 'car',
    // Indirect TPMS on this car, so these stay empty. A car with wheel sensors would fill them via mode 22.
    sensors: [
      { key: 'tire_fl', name: 'Front left' }, { key: 'tire_fr', name: 'Front right' },
      { key: 'tire_rl', name: 'Rear left' }, { key: 'tire_rr', name: 'Rear right' },
    ]},
];

// Known BLE serial services used by ELM327-style adapters.
// Full 128-bit form: some iOS Bluetooth browsers reject the short numeric IDs.
const BLE_SERVICES = [
  '0000fff0-0000-1000-8000-00805f9b34fb',
  '0000ffe0-0000-1000-8000-00805f9b34fb',
  '000018f0-0000-1000-8000-00805f9b34fb',
  'e7810a71-73ae-499d-8c15-faa9aef0c3f2',
];

const DTC_TEXT = {
  P0101: 'Mass air flow sensor range/performance', P0128: 'Coolant below thermostat regulating temperature',
  P0131: 'O2 sensor low voltage (bank 1 sensor 1)', P0135: 'O2 sensor heater circuit (bank 1 sensor 1)',
  P0141: 'O2 sensor heater circuit (bank 1 sensor 2)', P0171: 'System too lean (bank 1)', P0172: 'System too rich (bank 1)',
  P0300: 'Random or multiple cylinder misfire', P0301: 'Cylinder 1 misfire', P0302: 'Cylinder 2 misfire',
  P0303: 'Cylinder 3 misfire', P0304: 'Cylinder 4 misfire', P0335: 'Crankshaft position sensor circuit',
  P0340: 'Camshaft position sensor circuit', P0420: 'Catalyst efficiency below threshold (bank 1)',
  P0442: 'Evap system small leak', P0455: 'Evap system large leak', P0456: 'Evap system very small leak',
  P0500: 'Vehicle speed sensor', P0505: 'Idle control system', P0700: 'Transmission control system fault (see transmission codes)',
  P0715: 'Input/turbine speed sensor circuit', P0720: 'Output speed sensor circuit', P0730: 'Incorrect gear ratio',
  P0740: 'Torque converter clutch circuit', P2646: 'Rocker arm (VTEC) actuator system performance',
};


window.SCANNER_CONFIG = { MODULES, BLE_SERVICES, DTC_TEXT };
