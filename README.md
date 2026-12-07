# pmrem-ktx2

Pre-filter equirectangular HDR environment maps ahead of time, so a three.js viewer can skip the `PMREMGenerator` pass at load.

The tool runs three's own `PMREMGenerator` on each map in headless Chrome and reads back the result: the CubeUV atlas that three samples for image-based lighting. It writes the atlas as an RGB9E5 + zstd KTX2 file. The viewer loads that file with `KTX2Loader` and uses it as is. No Basis transcoder is involved, only the zstd decoder bundled with `KTX2Loader`.

```sh
npm install
npx pmrem-ktx2 studio.hdr sky.exr           # writes studio.ktx2 and sky.ktx2 next to the inputs
npx pmrem-ktx2 -o out/ maps/*.hdr
```

Inputs are equirectangular (2:1) Radiance `.hdr` or OpenEXR files. A 512×256 map gives a 384×512 atlas, and a 1024×512 map a 768×1024 one.

## Match the viewer's three.js version

The atlas layout belongs to three: the face placement, the number of blur levels and the blur per level all come from `PMREMGenerator`. An atlas made with one three version may render wrong with another, and nothing reports the error. So install the version the viewer uses:

```sh
npm install three@0.184.0
```

Then re-run the tool whenever the viewer upgrades three. Each file records the three revision it was made with in its `KTXwriter` metadata (`ktx info map.ktx2`).

## Using the atlas in three.js

```js
const texture = await ktx2Loader.loadAsync("studio.ktx2");
texture.mapping = THREE.CubeUVReflectionMapping;
texture.minFilter = texture.magFilter = THREE.LinearFilter; // KTX2Loader picks Nearest for uncompressed formats
scene.environment = texture;
scene.background = texture; // optional
```

[Smithsonian Voyager](https://github.com/Smithsonian/dpo-voyager) recognizes such an atlas by its 3:4 aspect ratio and does this by itself.

## What to expect

- **Load time:** the PMREM pass is skipped. It blocks the main thread for roughly 80–150 ms per map, depending on the GPU and the map size.
- **GPU memory:** 4 bytes per texel. That is 0.75 MiB for a 512×256 source, against 3 MiB for runtime PMREM, which keeps a half-float atlas and a scratch target of the same size.
- **Download size:** the file is larger than the `.hdr`, because the atlas holds every blur level plus a full-resolution copy. Expect about 120–230 KB for a 512×256 map. Larger sources mostly cost download size, so downsize big maps first, for example `vips resize big.hdr small.hdr 0.5`.
- **Quality:** renders are within 2/255 of runtime PMREM.

## Notes

- **GPU:** the tool prints the WebGL renderer it used. Without a usable GPU, Chrome falls back to SwiftShader, which is slower but works. Different GPUs and GL backends give slightly different bytes, mostly at the edges of very bright spots in the sharpest level. The difference is invisible in renders. If headless WebGL doesn't pick your GPU, try `--angle gl-egl` or `--angle vulkan`. `--browser /usr/bin/chromium` uses an installed browser instead of puppeteer's.
- **Row order:** the atlas is stored bottom row first, as it sits on the GPU. KTX2 textures aren't flipped at upload, and neither are three's render targets, so it renders the right way up.
- **Alpha:** the alpha channel is dropped. three's CubeUV sampling doesn't read it, and RGB9E5 has none.
- **Requirements:** Node ≥ 22.15, for `zlib.zstdCompressSync`.

## How it works

1. `bin/pmrem-ktx2.mjs` serves `lib/page.mjs` and the installed `three` from a local HTTP server, and opens the page with puppeteer.
2. The page loads each map with `HDRLoader` or `EXRLoader` (half-float, as a viewer would), runs `PMREMGenerator.fromEquirectangular()`, and posts the half-float atlas back.
3. `lib/ktx2.mjs` packs it to RGB9E5 (`EXT_texture_shared_exponent` reference algorithm) and writes a KTX2 file with three's bundled `ktx-parse` and zstd level 19. Its header and data format descriptor match what KTX-Software's `ktx create --format E5B9G9R9_UFLOAT_PACK32 --zstd 19` writes, and `ktx validate` accepts the files.

## License

Apache-2.0, see [LICENSE](LICENSE).
