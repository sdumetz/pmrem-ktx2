// Half-float RGBA atlas -> RGB9E5 + zstd KTX2 file.
import zlib from "node:zlib";
import {
	createDefaultContainer, write,
	VK_FORMAT_E5B9G9R9_UFLOAT_PACK32, KHR_SUPERCOMPRESSION_ZSTD,
} from "three/addons/libs/ktx-parse.module.js";

function halfToFloat(h) {
	const s = h & 0x8000 ? -1 : 1, e = (h >> 10) & 0x1f, m = h & 0x3ff;
	if (e === 0) return s * m * 2 ** -24;
	if (e === 31) return m ? NaN : s * Infinity;
	return s * (1 + m / 1024) * 2 ** (e - 15);
}

// EXT_texture_shared_exponent reference algorithm. Negative values and NaN become 0.
const N = 9, B = 15, EMAX = 31, MAXV = ((1 << N) - 1) / (1 << N) * 2 ** (EMAX - B);
const clamp = v => (v > 0 ? Math.min(v, MAXV) : 0);
function packRGB9E5(r, g, b) {
	r = clamp(r); g = clamp(g); b = clamp(b);
	const max = Math.max(r, g, b);
	let e = Math.max(-B - 1, Math.floor(Math.log2(max))) + 1 + B;
	if (Math.floor(max / 2 ** (e - B - N) + 0.5) === 1 << N) e++;
	const s = 2 ** (e - B - N);
	return (Math.floor(r / s + 0.5) | (Math.floor(g / s + 0.5) << 9) | (Math.floor(b / s + 0.5) << 18) | (e << 27)) >>> 0;
}

// What `ktx create --format E5B9G9R9_UFLOAT_PACK32` writes: linear, BT.709, one 32-bit plane,
// 9-bit R/G/B mantissas each paired with the shared 5-bit exponent (bit lengths are stored minus 1).
const sample = (bitOffset, bitLength, channelType, sampleLower, sampleUpper) =>
	({ bitOffset, bitLength, channelType, samplePosition: [0, 0, 0, 0], sampleLower, sampleUpper });
const RGB9E5_DFD = {
	vendorId: 0, descriptorType: 0, versionNumber: 2,
	colorModel: 1, colorPrimaries: 1, transferFunction: 1, flags: 0,
	texelBlockDimension: [0, 0, 0, 0],
	bytesPlane: [4, 0, 0, 0, 0, 0, 0, 0],
	samples: [
		sample(0, 8, 0, 0, 8448), sample(27, 4, 32, 15, 31),
		sample(9, 8, 1, 0, 8448), sample(27, 4, 33, 15, 31),
		sample(18, 8, 2, 0, 8448), sample(27, 4, 34, 15, 31),
	],
};

/**
 * @param {Uint16Array} half RGBA half-floats, as read back from the PMREM render target
 * @returns {Uint8Array} KTX2 file
 */
export function encodeKTX2(half, width, height, { writer = "pmrem-ktx2", zstdLevel = 19 } = {}) {
	const packed = new Uint32Array(width * height);
	for (let i = 0; i < packed.length; i++) {
		packed[i] = packRGB9E5(halfToFloat(half[i * 4]), halfToFloat(half[i * 4 + 1]), halfToFloat(half[i * 4 + 2]));
	}
	const raw = new Uint8Array(packed.buffer);
	const container = createDefaultContainer();
	Object.assign(container, {
		vkFormat: VK_FORMAT_E5B9G9R9_UFLOAT_PACK32,
		typeSize: 4,
		pixelWidth: width,
		pixelHeight: height,
		pixelDepth: 0,
		layerCount: 0,
		faceCount: 1,
		levelCount: 1,
		supercompressionScheme: KHR_SUPERCOMPRESSION_ZSTD,
		dataFormatDescriptor: [RGB9E5_DFD],
		keyValue: { KTXwriter: writer, KTXwriterScParams: `--zstd ${zstdLevel}` },
		levels: [{
			levelData: new Uint8Array(zlib.zstdCompressSync(raw, { params: { [zlib.constants.ZSTD_c_compressionLevel]: zstdLevel } })),
			uncompressedByteLength: raw.byteLength,
		}],
	});
	return write(container, { keepWriter: true });
}
