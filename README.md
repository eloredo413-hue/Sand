# Lost Corridors: a 3D maze game for Android

A first-person 3D labyrinth game with six different maps. Collect every glowing relic to open the
portal, then find your way out.

![Screenshots of the six maps](docs/screenshots.jpg)

**Download:** [`release/LostCorridors.apk`](release/LostCorridors.apk). Copy it to an Android phone (Android 5.0 or later)
and open it. You will need to allow "Install unknown apps" for your browser or file manager.

## Maps

| # | Map | Setting | Size | Relics |
|---|-----|---------|------|--------|
| 1 | The Catacombs | Torch-lit brick tunnels with wet flagstones | 7×7 | 2 |
| 2 | Hedge Garden | Open-air hedge maze, sun and shadows | 10×10 | 3 |
| 3 | Frozen Caverns | Ice walls, snow, glowing crystals | 12×12 | 3 |
| 4 | Sunset Ruins | Sandstone temple at dusk, drifting sand | 14×14 | 4 |
| 5 | Abandoned Facility | Rusted steel, red emergency lamps | 16×16 | 4 |
| 6 | Obsidian Depths | Volcanic rock with glowing lava veins | 19×19 | 5 |

You unlock each map by finishing the one before it. Your best time on each map is saved.

## Graphics
- three.js physically based rendering with ACES tone mapping, fog and environment reflections.
- All textures are made in code when a map loads: albedo, normal, roughness/metalness and
  emissive maps for bricks, leaves, ice, sandstone, rusted metal, obsidian, flagstones, grass,
  snow, sand, diamond plate and basalt. That keeps the APK small (about 330 KB, sounds included).
- A flashlight with a beam pattern and real-time shadows, a moving sun with shadows on the
  outdoor maps, and flickering torches that light the walls.
- Floating dust, snow or embers, head bob, and a minimap that only shows the parts you've explored.
- Player sounds are real recordings: footsteps for each surface (stone, grass, snow, sand, metal
  plate) that alternate left and right foot, never repeat the same clip twice in a row, and vary in
  pitch. You also hear a thud when you run into a wall, heavy breathing when your stamina runs low,
  a flashlight click, and pickup and portal sounds.
- Every map has its own room echo: long and dark in the catacombs, bright in the ice caves,
  almost none outdoors. Background ambience is made in code.
- [Listen to a 25-second sound preview](docs/sound-preview.mp3)

## Credits
Sound effects: **"Impact Sounds" by [Kenney](https://kenney.nl)**, released under
[CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) (public domain: free for any use,
including commercial use, and no attribution required). The license file is in
`web/sounds/LICENSE-CC0.txt`. The files were taken from the CC0-licensed GitHub copy of the pack,
`Boyquotes/kenney-impact-sounds-for-godot`.

## Controls
- **Touch:** drag on the left half of the screen to walk and on the right half to look. Hold RUN to
  sprint (it uses stamina). LIGHT turns the flashlight on and off, MAP shows the explored map, and
  Back pauses the game.
- **Keyboard (browser):** WASD to walk, the mouse to look (click to lock it), Shift to sprint, F for
  the flashlight, M for the map, Esc to pause.

Settings let you pick Low, Medium or High graphics and set look sensitivity and sound.

## Building
The APK is built with Ubuntu/Debian's packaged Android tools, so it needs neither Gradle nor
Google's SDK download servers:

```bash
sudo apt-get install android-sdk-platform-23 aapt dalvik-exchange zipalign apksigner
./build-apk.sh          # -> release/LostCorridors.apk
```

To play in a desktop browser: `cd web && npm install && npm run build && cp index.html dist/`,
then open `web/dist/index.html`.

### Layout
- `web/src/main.js`: game loop, level building, lighting, player movement and collision, HUD, menus
- `web/src/textures.js`: procedural PBR texture generators
- `web/src/maze.js`: maze generation (recursive backtracker with extra loops) and BFS
- `web/src/audio.js`: sound engine (sample playback, room reverb, breathing, ambience)
- `web/src/samples.js`, `web/sounds/`: embedded CC0 sound samples
- `android/`: manifest, `MainActivity` (full-screen WebView) and launcher icons
- `tools/make-icon.js`: draws the launcher icon

`android/debug.keystore` is a self-signed key (password `android`). Builds signed with it can be
installed over each other. For a Play Store release, use your own key by setting `KEYSTORE=/path/to/key`.
