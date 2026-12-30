# razer-synapse-linux

Runs Razer Synapse 4 on Linux: Razer's own client on Linux Electron, with
its Windows-only parts replaced. The goal is a full replacement for
OpenRazer. The approach follows
[steelseries-gg-linux](https://github.com/TheWoomy27/steelseries-gg-linux).

This is an unofficial project, not affiliated with or endorsed by Razer.
Nothing of Razer's is in this repository: `synapse-setup` downloads the
client from Razer and unpacks it on your machine.

## State

Early. The dashboard and the Basilisk V3's page work, as a guest or signed in
to a Razer account (signing in is untested). On a real Basilisk V3 these work:

- DPI and DPI stages, polling rate
- lighting brightness and the nine quick effects
- button assignments: mouse buttons, keys and key combinations, media keys,
  sensitivity, profiles, Hypershift, disabling, and most Windows shortcuts

The mouse stores button assignments itself, so they also work without Synapse.
Not all kinds have been tried by hand. Macros, text, launching programs or
websites, microphone controls and a few shortcuts need a mapping engine, which
does not exist yet: Synapse shows a notice and the button keeps its function.
The left button cannot be reassigned.

Synapse draws the effects while it runs. When it closes, the mouse goes back
to the effect stored in it; if Synapse is killed, the last picture stays until
the mouse is plugged in again. Speeds and shapes are our own reading of
Synapse's settings and may differ from Windows. Audio Meter needs `parec`.
Ambient Awareness reads the screen while it is selected. On Wayland the desktop
asks which screen to share. If you say no, the lights stay dark until you choose
the effect again. Each of the six lights on the headset's ring shows the main
colour of the part of the screen on its side. That holds for the right ear cup;
the left one shows the same colours mirrored.

Scroll wheel settings are sent to the mouse but have not been tried out. Not
working yet: macros, calibration, Bluetooth, and every device not named here.

The Barracuda X Chroma works through its USB dongle. Synapse shows its battery
level, and sets sidetone, the equalizer, lighting and the time after which it
turns itself off (this last one has been tried on a simulated headset only).
The volume and microphone controls do nothing, and THX is missing. Firmware
updates are blocked.

The Razer Chroma app runs too, next to Synapse or alone. Its new parts below
have been tried with a simulated mouse and headset only.

- **Chroma Studio** puts its effects on the devices, in layers and per light,
  once you press Save. As on Windows, its settings stay grey until a light is
  selected. Chroma Generate does nothing yet, and there is no picking of colours
  or areas from the screen.
- **Visualizer** follows the sound output. It needs `parec`, and `pactl` to
  choose an output other than the default. How it divides the sound into bars is
  our own reading.
- **Games and programs** that use Razer's Chroma REST interface
  (`http://localhost:54235/razer/chromasdk`) can set the lights. The first one in
  the app's list that is switched on and running has them, and Synapse's own
  effect returns when it ends. Only this computer can connect, and websites are
  refused. This works while Synapse or Chroma runs. Most Windows games use Razer's
  `RzChromaSDK64.dll` instead. There is no such file for Wine and Proton yet, so
  those games cannot set the lights.
- **Connect** opens, but its list stays empty: other makers' devices are not
  supported. Haptics are missing.

Synapse and OpenRazer cannot use the mouse at the same time. Synapse shows no
mouse while OpenRazer runs. To turn OpenRazer off for your user:

    systemctl --user disable --now openrazer-daemon
    systemctl --user mask openrazer-daemon

`systemctl --user unmask openrazer-daemon` and `enable --now` bring it back.

Your user needs access to the devices' hidraw nodes. This installs udev rules
that give it to whoever is logged in at the computer. Run it again after an
update that adds a device:

    sudo packaging/install-rules.sh

Synapse starts at login without a window, through an entry in
`~/.config/autostart`. Synapse writes that entry itself whenever it runs; turn
it off in your desktop's autostart settings and it stays off. A click on the
tray icon opens the window, and so does starting Synapse again. Once the Chroma
app has been opened, the same entry starts it as well.

## Install

Each [release](https://github.com/newnetmp3/razer-synapse-linux/releases) has an
AppImage for 64-bit Intel and AMD computers. It brings its own Electron and
7-Zip, so nothing else has to be installed. Make it executable and start it:

    chmod +x Razer_Synapse-*-x86_64.AppImage
    ./Razer_Synapse-*-x86_64.AppImage

The first start downloads Synapse from Razer and shows how far it is. If your
devices do not show up, give your user access to them, once:

    ./Razer_Synapse-*-x86_64.AppImage --system-setup

| Option | Effect |
| --- | --- |
| `--install` | copy the AppImage to `~/.local/bin` and add Synapse and Chroma to the menu |
| `--uninstall` | remove those again; settings are kept |
| `--chroma` | open the Chroma app |
| `--system-setup` | install the udev rules, as root |
| `--update-client` | get the current Synapse from Razer |
| `--self-test` | check that the AppImage can run on this system |

Ubuntu 24.04 and later let only programs they know use the sandbox that Electron
shows web pages in. There `--system-setup` also installs an AppArmor profile for
the AppImage. The profile goes by the file's path, so use `--install` first and
then run `~/.local/bin/razer-synapse.AppImage --system-setup`.

## Run it from source

Needed: Rust, 7-Zip, and Electron 41 or newer (43 is tested).

    cargo build --release
    target/release/synapse-setup
    bin/razer-synapse

`bin/razer-chroma` opens the Chroma app. It is part of the same client, so
nothing more has to be imported; on its first start it downloads about 30 MB.

The interface itself is loaded from `apps.razer.com`, so the first start
needs a network connection. On the first start Synapse downloads about
100 MB of its own modules. The dashboard then takes about a minute to appear.

## How it works

- `setup/` asks Razer's public package list for the current version, checks
  the download against the list's checksum and unpacks the client into
  `~/.local/share/razer-synapse-linux`.
- `client/linux/bootstrap.js` prepares the environment and runs the client's
  own main script. `patches.js` changes its source in memory.
- `client/linux/shims/` replaces its native Node modules, and
  `client/linux/native/` seven DLLs: `SysUtilsNative`, `mapping_engine`
  (remapping, macros), `simple_service` (audio), `RzLightingEngineApi`, and for
  the Chroma app `RzChromaSDKProxy`, `chroma_native_sdk` and `audvisNative`.
- `client/linux/chroma/` takes the place of Razer's Chroma service. `rest.js` is
  the interface for games, `applist.js` the list in Synapse (port 1337),
  `service.js` decides who has the lights, and `grids.js` fits a picture to a
  device.
- `client/linux/lighting/` draws the effects. For Reactive it reads the
  mouse's buttons, for Audio Meter the loudness of the sound output, and for
  Ambient Awareness a coarse copy of the screen, each only while that effect
  runs. None of it is passed on to Razer's pages, only the resulting colours.
  The Visualizer is different: Razer's page draws it, so while it is on that page
  gets the height of 256 bars, 25 times a second, but never the sound itself.
- `client/linux/devices/` is where devices come from. `real.js` finds the
  mouse and talks to it with the small Node addon in `hidraw/`. `policy.js`
  lists the commands that may change it. All others are held back, logged and
  answered as done, among them the software mode that needs a mapping engine.
  `buttons.js` describes the mouse's buttons. `headset.js` is the Barracuda:
  its reports, and the questions and settings that may reach it.
- `client/linux/native/shortcuts.js` gives the mouse the key combinations that
  Synapse would leave to its mapping engine.

The client and Razer's pages are told they run on Windows, because they know
nothing else. Synapse's installer page saves its Windows files in the profile,
but none of them is ever run: drivers and the helpers that the installations of
Synapse and Chroma insist on are reported as done, and other programs are refused.

Razer's client starts no other programs, its crash reports to Sentry are
blocked, and no computer name or machine id is given to Razer's pages.
They see stand-ins for the devices' serial numbers.

## Development

    cargo test
    npm --prefix client test
    packaging/appimage/build.sh

The last one builds the AppImage into `dist/`. GitHub does the same for every
published release and attaches it; the release's tag must be `v` and the version
in `setup/Cargo.toml`.

| Variable | Effect |
| --- | --- |
| `SYNAPSE_LINUX_DEBUG_DIR` | write page logs, text and pictures there; a file `<page id>.run.js` in it runs in that page |
| `SYNAPSE_LINUX_DEVICES` | `simulated` for a simulated mouse and headset, `none` for no devices |
| `SYNAPSE_LINUX_ELECTRON` | Electron to use |

## Licence

MIT, see [LICENSE](LICENSE). It covers this project only, not the software that
`synapse-setup` downloads from Razer.
