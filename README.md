# Civic Scanner

A phone dashboard for a Bluetooth Low Energy (BLE) ELM327 OBD2 adapter, built for a 2012 Honda Civic.
It shows a tachometer and speed, engine readings, check engine light status, and stored and pending trouble codes.

## Use it
Open the GitHub Pages link in **Bluefy** on iPhone (Safari can't use Bluetooth), or in Chrome on Android.
Turn the key to ON, tap **Connect to dongle**, and pick the adapter. **Demo** shows simulated data.

## Files
- `index.html`: page layout
- `styles.css`: look
- `sensors.js`: **the sensor registry, the file to edit to add readings**
- `app.js`: Bluetooth link, ELM327 commands, parsing, polling, drawing
- `finder.js`: transmission finder (module scan, identifier sweep, watch and record)

## Adding transmission data
Honda transmission values come from the transmission module (CAN header `7E1`) via mode 22 commands.
Test a command in the page's "Adapter console", then add an entry to the `transmission` list in `sensors.js`:

```js
{ key: 'atf', name: 'Fluid temp', cmd: '22XXXX', header: '7E1', every: 10,
  unit: { us: '°F', metric: '°C' }, decode: (b, metric) => /* bytes -> number */ 0 },
```

## Tires
The 2012 Civic uses indirect TPMS (wheel speed comparison via ABS), so there is no per-tire pressure to read.
