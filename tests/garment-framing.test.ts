import { expect, test } from "bun:test";
import {
	type GarmentBounds,
	garmentFrameLayout,
	transparentGarmentBounds,
} from "../src/lib/garment-framing";

test("transparent bounds ignore faint alpha noise and preserve opaque photos", () => {
	const data = new Uint8ClampedArray(10 * 10 * 4);
	data[3] = 5;
	for (let y = 2; y < 9; y++)
		for (let x = 3; x < 8; x++) data[(y * 10 + x) * 4 + 3] = 255;
	expect(transparentGarmentBounds(data, 10, 10)).toEqual({
		x: 3,
		y: 2,
		width: 5,
		height: 7,
		imageWidth: 10,
		imageHeight: 10,
	});
	expect(
		transparentGarmentBounds(new Uint8ClampedArray(400), 10, 10),
	).toBeNull();
	expect(
		transparentGarmentBounds(new Uint8ClampedArray(400).fill(255), 10, 10),
	).toBeNull();
});

test("different canvases keep the same garment height and center without stretching or clipping", () => {
	const views: GarmentBounds[] = [
		{
			x: 10,
			y: 20,
			width: 180,
			height: 200,
			imageWidth: 220,
			imageHeight: 240,
		},
		{
			x: 150,
			y: 30,
			width: 90,
			height: 210,
			imageWidth: 400,
			imageHeight: 280,
		},
		{
			x: 20,
			y: 10,
			width: 250,
			height: 190,
			imageWidth: 300,
			imageHeight: 210,
		},
	];
	for (const [width, height] of [
		[600, 500],
		[300, 400],
		[400, 240],
	]) {
		const displayed = views.map((view) => {
			const layout = garmentFrameLayout(view, views, width, height);
			const scale = layout.height / view.imageHeight;
			expect(layout.width / view.imageWidth).toBeCloseTo(scale);
			expect(layout.left + (view.x + view.width / 2) * scale).toBeCloseTo(
				width / 2,
			);
			expect(layout.top + (view.y + view.height / 2) * scale).toBeCloseTo(
				height / 2,
			);
			expect(view.width * scale).toBeLessThanOrEqual(width - 44 + 0.0001);
			expect(view.height * scale).toBeLessThanOrEqual(height - 44 + 0.0001);
			return view.height * scale;
		});
		expect(Math.max(...displayed) - Math.min(...displayed)).toBeLessThan(0.001);
	}
});


test('shoe front and side keep equal longest-side size without inflating the side or clipping',()=>{
  const views:GarmentBounds[]=[{x:40,y:20,width:100,height:260,imageWidth:180,imageHeight:300},{x:10,y:80,width:300,height:100,imageWidth:330,imageHeight:260}];
  const lengths=views.map(view=>{
    const layout=garmentFrameLayout(view,views,172,196,12,'longest-side');
    const scale=layout.width/view.imageWidth;
    expect(layout.left+(view.x+view.width/2)*scale).toBeCloseTo(86);
    expect(layout.top+(view.y+view.height/2)*scale).toBeCloseTo(98);
    expect(view.width*scale).toBeLessThanOrEqual(148.00001);
    expect(view.height*scale).toBeLessThanOrEqual(172.00001);
    return Math.max(view.width,view.height)*scale;
  });
  expect(lengths[0]).toBeCloseTo(lengths[1]);
  expect(lengths[0]).toBeGreaterThan(140);
});
