import { render, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { AlbumWaves } from "./AlbumWaves";
import type { RGB } from "./palette";

/** A WebGL context whose shaders never compile, as some drivers hand out. */
function brokenContext() {
	const loseContext = vi.fn();
	const gl = {
		VERTEX_SHADER: 1,
		FRAGMENT_SHADER: 2,
		COMPILE_STATUS: 3,
		LINK_STATUS: 4,
		createShader: () => ({}),
		shaderSource: () => undefined,
		compileShader: () => undefined,
		getShaderParameter: () => false,
		createProgram: () => ({}),
		getExtension: (name: string) => (name === "WEBGL_lose_context" ? { loseContext } : null),
	};
	return { gl, loseContext };
}

const COLORS: RGB[] = [
	[40, 90, 30],
	[120, 200, 80],
	[10, 50, 20],
	[30, 80, 50],
];

it("hands back the GPU context when the shader won't build, and falls back to CSS", async () => {
	const contexts: ReturnType<typeof brokenContext>[] = [];
	const getContext = () => {
		const context = brokenContext();
		contexts.push(context);
		return context.gl;
	};
	vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(getContext as unknown as HTMLCanvasElement["getContext"]);
	const { container } = render(<AlbumWaves colors={COLORS} motion="still" />);
	await waitFor(() => expect(container.firstElementChild).toHaveAttribute("data-renderer", "css"));
	// One context to check that WebGL exists, one for the waves themselves: both released.
	expect(contexts).toHaveLength(2);
	for (const context of contexts) expect(context.loseContext).toHaveBeenCalled();
});

/** A WebGL context that compiles and draws, counting its draws. */
function workingContext() {
	const drawArrays = vi.fn();
	const noop = () => undefined;
	const gl = {
		VERTEX_SHADER: 1,
		FRAGMENT_SHADER: 2,
		COMPILE_STATUS: 3,
		LINK_STATUS: 4,
		NO_ERROR: 0,
		createShader: () => ({}),
		shaderSource: noop,
		compileShader: noop,
		getShaderParameter: () => true,
		createProgram: () => ({}),
		attachShader: noop,
		linkProgram: noop,
		getProgramParameter: () => true,
		useProgram: noop,
		createBuffer: () => ({}),
		bindBuffer: noop,
		bufferData: noop,
		getAttribLocation: () => 0,
		enableVertexAttribArray: noop,
		vertexAttribPointer: noop,
		getUniformLocation: () => ({}),
		uniform1f: noop,
		uniform2f: noop,
		uniform3f: noop,
		viewport: noop,
		drawArrays,
		readPixels: (_x: number, _y: number, _w: number, _h: number, _f: number, _t: number, px: Uint8Array) => px.fill(200),
		isContextLost: () => false,
		getError: () => 0,
		getExtension: () => ({ loseContext: noop }),
	};
	return { gl, drawArrays };
}

it("wakes only for the frames it draws, not on every display refresh", async () => {
	// A fresh module: the test above leaves WebGL marked as unusable.
	vi.resetModules();
	const { AlbumWaves: Waves } = await import("./AlbumWaves");
	const { gl, drawArrays } = workingContext();
	vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation((() => gl) as unknown as HTMLCanvasElement["getContext"]);
	vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "requestAnimationFrame", "cancelAnimationFrame", "performance"] });
	try {
		const frames = vi.spyOn(window, "requestAnimationFrame");
		const { container } = render(<Waves colors={COLORS} motion="flow" />);
		expect(container.firstElementChild).toHaveAttribute("data-renderer", "webgl");
		await vi.advanceTimersByTimeAsync(2_000);
		frames.mockClear();
		drawArrays.mockClear();
		await vi.advanceTimersByTimeAsync(1_000);
		// At most 24 frames a second (a 60 Hz display rounds it down to 20), and no wake-ups between.
		expect(drawArrays.mock.calls.length).toBeGreaterThanOrEqual(18);
		expect(drawArrays.mock.calls.length).toBeLessThanOrEqual(24);
		expect(frames.mock.calls.length).toBeLessThanOrEqual(drawArrays.mock.calls.length + 2);
	} finally {
		vi.useRealTimers();
	}
});
