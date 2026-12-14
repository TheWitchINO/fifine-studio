const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');

function studio() {
  const elements = new Map();
  const calls = [];
  const element = selector => {
    if (!elements.has(selector)) elements.set(selector, { addEventListener() {}, setAttribute() {} });
    return elements.get(selector);
  };
  const context = vm.createContext({
    setTimeout: () => 0,
    window: { addEventListener() {}, __TAURI__: { core: { invoke: async name => calls.push(name) } } },
    document: { querySelector: element, querySelectorAll: () => [], addEventListener() {} },
    localStorage: { getItem: () => null, setItem() {} },
  });
  const source = fs.readFileSync(require.resolve('../ui/app.js'), 'utf8');
  vm.runInContext(source.replace(/\bboot\(\);\s*$/, ''), context);
  return { run: script => vm.runInContext(script, context), calls };
}

test('pause and resume in the preview leave device playback alone', async () => {
  const { run, calls } = studio();
  await run("$('#playButton').onclick()");
  assert.equal(run('state.playing'), false);
  await run("$('#playButton').onclick()");
  assert.equal(run('state.playing'), true);
  assert.deepEqual(calls, []);
});

test('ping-pong preview traverses the same loop already built for hardware', () => {
  const { run } = studio();
  const order = run(`
    state.loopMode = 'pingpong';
    const sequence = applyLoopMode(['A', 'B', 'C', 'D']);
    Array.from({ length: 8 }, () => {
      const frame = sequence[state.previewFrame];
      advancePreviewFrame(sequence.length);
      return frame;
    }).join('');
  `);
  assert.equal(order, 'ABCDCBAB');
});

test('reversing a horizontal gradient swaps its displayed endpoints once', () => {
  const { run } = studio();
  const endpoints = run(`
    state.activeScene = { colors: ['#ff0000', '#0000ff'] };
    state.colorMode = 'gradient';
    state.direction = 'reverse';
    const [frame] = transformSceneFrames([Array.from({ length: 126 }, () => [255, 255, 255])]);
    [rgbHex(frame[0]), rgbHex(frame[20])].join(' ');
  `);
  assert.equal(endpoints, '#0000ff #ff0000');
});

test('all bundled scenes contain renderable 21 by 6 RGB frames, including static Pure white', () => {
  const { run } = studio();
  const normalize = run('normalizePresetFrames');
  const names = run('state.scenes.map(s => s.presetFile)');
  assert.equal(names.length, 20);
  for (const name of names) {
    const { frames } = JSON.parse(fs.readFileSync(require.resolve(`../ui/presets/${name}.json`), 'utf8'));
    const normalized = normalize(frames);
    assert.ok(normalized.length > 0, name);
    assert.ok(normalized.every(frame => frame.length === 126 && frame.every(pixel => pixel.length === 3)), name);
    if (name === 'preset-11') assert.equal(normalized.length, 1);
  }
});

test('preview timeline keeps MP4 duration at fractional frame intervals across speeds', () => {
  const {run} = studio();
  run("state.activeScene={frameDurations:Array(150).fill(1000/15)};state.frameRate=50;state.loopMode='loop'");
  for(const [speed,count] of [[50,1000],[100,500],[200,250]]) {
    assert.equal(run("$('#speed').value="+speed+";expandFrameDurations(Array(150).fill('X')).length"),count);
  }
});
test('preview skips sub-frame intervals without losing the source timing',()=>{
  const {run}=studio();
  const result=run(`
    state.activeScene={frameDurations:[4,4,42,50]};state.frameRate=20;state.loopMode='loop';
    const timeline=expandFrameDurations(['A','B','C','D']);
    [timeline.length,timeline.at(0),timeline.at(1)].join('');
  `);
  assert.equal(result,'2AD');
});
