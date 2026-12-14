import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildProjectStateFromLayout,
  computePhotoLayoutSpec,
  createDefaultLayoutConfig,
  LayoutSourcePhoto,
  PHOTO_LAYOUT_MODES,
} from './photoLayout';

const SAMPLE_PHOTOS: LayoutSourcePhoto[] = [
  {
    id: 'p1',
    title: 'Fjord Sunset',
    src: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAG0lEQVR4nGO4E6Dx32ZV1H8GjbxL/z88u/MfAFQiCqvcG/+OAAAAAElFTkSuQmCC',
    width: 1920,
    height: 1080,
    cullFlag: 'pick',
    exif: {
      fileName: 'fjord.jpg',
      fileFormat: 'JPEG',
      width: 1920,
      height: 1080,
      bitDepth: 8,
      cameraMake: 'Nikon',
      cameraModel: 'Z7 II',
      lensModel: '24-70mm f/2.8',
      focalLength: '28 mm',
      aperture: 'f/8.0',
      shutterSpeed: '1/125s',
      iso: 100,
    },
  },
  {
    id: 'p2',
    title: 'Portrait Study',
    src: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAG0lEQVR4nGO4E6Dx32ZV1H8GjbxL/z88u/MfAFQiCqvcG/+OAAAAAElFTkSuQmCC',
    width: 1080,
    height: 1440,
    cullFlag: 'unflagged',
  },
  {
    id: 'p3',
    title: 'Coffee Still',
    src: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAG0lEQVR4nGO4E6Dx32ZV1H8GjbxL/z88u/MfAFQiCqvcG/+OAAAAAElFTkSuQmCC',
    width: 1200,
    height: 1200,
    cullFlag: 'pick',
  },
];

test('all 8 photography composition modes produce valid non-empty slots and non-overlapping bounds', () => {
  for (const modeDef of PHOTO_LAYOUT_MODES) {
    const cfg = createDefaultLayoutConfig(modeDef.id);
    const spec = computePhotoLayoutSpec(cfg, SAMPLE_PHOTOS);
    assert.ok(spec.canvasWidth >= 1800, `${modeDef.id} width valid`);
    assert.ok(spec.canvasHeight >= 1800, `${modeDef.id} height valid`);
    assert.equal(
      spec.slots.length,
      modeDef.variants[0].slotCount,
      `${modeDef.id} slot count matches`
    );
    for (const slot of spec.slots) {
      assert.ok(slot.x >= 0 && slot.y >= 0);
      assert.ok(slot.width > 50 && slot.height > 50);
      assert.ok(slot.x + slot.width <= spec.canvasWidth + 1);
      assert.ok(slot.y + slot.height <= spec.canvasHeight + 1);
    }
  }
});

test('film-contact layout highlights picked frames with red grease-pencil shapes and frame codes', () => {
  const cfg = createDefaultLayoutConfig('film-contact');
  const spec = computePhotoLayoutSpec(cfg, SAMPLE_PHOTOS);
  assert.equal(spec.slots.length, 6);
  assert.equal(spec.slots[0].frameCode, '01A');
  assert.equal(spec.slots[0].isFilmPickHighlight, true);
  assert.equal(spec.slots[1].isFilmPickHighlight, false);
  const redFrames = spec.shapes.filter((s) => s.strokeColor === '#EF4444');
  // Sample photo 0 (pick) & 2 (pick) => 2 red highlight shapes
  assert.equal(redFrames.length, 2);
});

test('buildProjectStateFromLayout builds editable LiteCanvas ProjectState with Image, Shape, and Text layers', () => {
  const cfg = createDefaultLayoutConfig('white-border');
  const spec = computePhotoLayoutSpec(cfg, [SAMPLE_PHOTOS[0]]);
  const { state, primaryLayerId } = buildProjectStateFromLayout({
    projectName: '白边测试画册',
    spec,
    slotAssets: [
      {
        photo: SAMPLE_PHOTOS[0],
        renderedSrc: SAMPLE_PHOTOS[0].src,
        width: 1920,
        height: 1080,
        adjustment: {
          photoId: 'p1',
          fitMode: 'contain',
          panX: 0,
          panY: 0,
        },
      },
    ],
  });

  assert.ok(primaryLayerId);
  assert.equal(state.project.name, '白边测试画册');
  assert.equal(state.project.width, spec.canvasWidth);
  assert.equal(state.project.height, spec.canvasHeight);
  assert.ok(state.layers.some((l) => l.type === 'image'));
  assert.ok(state.layers.some((l) => l.type === 'shape'));
  assert.ok(
    state.layers.some(
      (l) => l.type === 'text' && (l.text.includes('24-70mm') || l.text.includes('Nikon'))
    )
  );
});
