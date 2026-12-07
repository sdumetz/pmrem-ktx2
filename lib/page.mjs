// Runs in the browser: equirectangular HDR -> PMREMGenerator -> CubeUV atlas, read back as half-floats.
import * as THREE from "three";
import { HDRLoader } from "three/addons/loaders/HDRLoader.js";
import { EXRLoader } from "three/addons/loaders/EXRLoader.js";

const renderer = new THREE.WebGLRenderer({ antialias: false });
const gl = renderer.getContext();
const info = gl.getExtension("WEBGL_debug_renderer_info");

window.prefilter = async function (index, name) {
	// Default data type (half-float), as in a viewer loading the same file.
	const loader = /\.exr$/i.test(name) ? new EXRLoader() : new HDRLoader();
	const texture = await loader.loadAsync(`/input/${index}`);
	const pmrem = new THREE.PMREMGenerator(renderer);
	const target = pmrem.fromEquirectangular(texture);
	const { width, height } = target;
	// Rows come back bottom row first, the order a render target has on the GPU: keep it,
	// KTX2 textures aren't flipped at upload either.
	const data = new Uint16Array(width * height * 4);
	renderer.readRenderTargetPixels(target, 0, 0, width, height, data);
	await fetch(`/output/${index}`, { method: "POST", body: data });
	texture.dispose();
	target.dispose();
	pmrem.dispose();
	return {
		source: [texture.image.width, texture.image.height],
		width,
		height,
		revision: THREE.REVISION,
		renderer: info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
	};
};
