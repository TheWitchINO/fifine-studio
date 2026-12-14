const tauriInvoke = window.__TAURI__?.core?.invoke;
const invoke = tauriInvoke || (async command => {
  if (command === 'list_devices') {
    return [
      { id: 'am8t', name: 'fifine AM8T', profile_id: 'am8t', status: 'preview', brightness: 80 },
      { id: 'bm38', name: 'fifine BM38', profile_id: 'bm38', status: 'preview', brightness: 80 },
    ];
  }
  return null;
});

const $ = selector => document.querySelector(selector);
function setText(selector, value) {
  const element = $(selector);
  if (!element) return;
  element.textContent = value;
  if (selector === '#connectionText') element.title = value;
}
const hexRgb = value => [1, 3, 5].map(offset => parseInt(value.slice(offset, offset + 2), 16));
const rgbHex = ([red, green, blue]) => `#${[red, green, blue].map(channel => Math.max(0, Math.min(255, Math.round(channel))).toString(16).padStart(2, '0')).join('')}`;
const blendRgb = (first, second, amount) => first.map((channel, index) => channel * (1 - amount) + second[index] * amount);

const PRESET_META = [
  ['Kaleidoscope', '万花筒', ['#7c5cff', '#22d3ee'], 0],
  ['Soft sparks', '丝丝点点', ['#d9a7ff', '#7dd3fc'], 1],
  ['Four-color breathing', '四色呼吸', ['#f59e0b', '#34d399'], 2],
  ['Gene spiral', '基因螺旋', ['#a78bfa', '#f472b6'], 3],
  ['Energy burst', '斗志爆发', ['#fb7185', '#facc15'], 4],
  ['Moving stripes', '条纹前进', ['#38bdf8', '#6366f1'], 5],
  ['Color stripes', '条纹变幻', ['#22c55e', '#06b6d4'], 6],
  ['Stacked stripes', '条纹堆叠', ['#f97316', '#ec4899'], 7],
  ['Simulated waves', '模拟海浪', ['#0ea5e9', '#14b8a6'], 8],
  ['Modern art', '现代艺术', ['#f43f5e', '#8b5cf6'], 9],
  ['Lightning', '电闪雷鸣', ['#e0f2fe', '#818cf8'], 10],
  ['Pure white', '纯白', ['#ffffff', '#cbd5e1'], 11],
  ['Looping lines', '线条循环', ['#2dd4bf', '#a3e635'], 12],
  ['Fireworks', '绽放花火', ['#f472b6', '#fbbf24'], 13],
  ['Network rain', '网状雨', ['#60a5fa', '#34d399'], 14],
  ['Energy shield', '能量护罩', ['#22d3ee', '#a78bfa'], 15],
  ['Color blocks', '色块切换', ['#fb7185', '#60a5fa'], 16],
  ['Color rotation', '色彩旋转', ['#f59e0b', '#8b5cf6'], 17],
  ['Radar', '雷达', ['#4ade80', '#166534'], 18],
  ['Matrix', '黑客帝国', ['#4ade80', '#052e16'], 19],
];

const DEVICE_GEOMETRY = {
  am8t: [6, 3], 'am8-pro': [6, 3], am9: [5, 6], am68: [5, 5], 'a8-plus': [5, 15], a9: [5, 15],
  'h9c-neo': [1, 9], h13: [6, 5], h16: [2, 2], h18v: [1, 9], h19: [6, 5], k688x: [6, 3],
  'k688x-wireless': [6, 3], sc8: [4, 7], sc9: [4, 7], 'bm66-pro': [1, 32], 'bm88-pro': [1, 36],
  bs6: [1, 15], bs6d: [1, 15], bs9: [1, 15], bs9d: [1, 15], ls2: [1, 20], ls6: [1, 120],
  'led-band': [1, 200], 'light-box': [1, 400], 'freqchip-hid': [1, 48], bm38: [1, 48],
};
const DEVICE_IMAGES = {
  am8t: 'AM8.png', 'am8-pro': 'AM8pro.png', am9: 'AM9.png', am68: 'AM68.png', 'a8-plus': 'A9.png', a9: 'A9.png',
  h13: 'H13.png', h16: 'H16.png', h18v: 'H18V.png', h19: 'H19.png', k688x: 'K688X.png', 'k688x-wireless': 'K688X.png',
  sc8: 'SC8.png', sc9: 'SC9.png', 'bm66-pro': 'BM66PRO.png', 'bm88-pro': 'BM88PRO.png', bs6: 'BS6.png', bs6d: 'BS6.png',
  bs9: 'BS9.png', bs9d: 'BS9.png', ls2: 'LS2.png', ls6: 'LS6.png', bm38: 'BM38.png', 'freqchip-hid': 'BM38.png', 'h9c-neo': 'H9C.png',
};
function deviceImage(profileId) {
  const file = DEVICE_IMAGES[profileId];
  if (!file) return '';
  return file === 'K688X.png' ? 'assets/devices/K688X.png' : `assets/products/${file}`;
}

function hslToRgb(hue, saturation, lightness) {
  const chroma = (1 - Math.abs(2 * lightness - 1)) * saturation;
  const part = (hue / 60) % 2;
  const x = chroma * (1 - Math.abs(part - 1));
  const match = lightness - chroma / 2;
  const channels = hue < 60 ? [chroma, x, 0] : hue < 120 ? [x, chroma, 0] : hue < 180 ? [0, chroma, x] : hue < 240 ? [0, x, chroma] : hue < 300 ? [x, 0, chroma] : [chroma, 0, x];
  return channels.map(channel => (channel + match) * 255);
}

function buildPresetFrames(mode, colors, frameCount = 18) {
  const first = hexRgb(colors[0]);
  const second = hexRgb(colors[1]);
  return Array.from({ length: frameCount }, (_, frameIndex) => {
    const phase = frameIndex / frameCount;
    return Array.from({ length: 126 }, (_, pixelIndex) => {
      const x = pixelIndex % 21;
      const y = Math.floor(pixelIndex / 21);
      const nx = x / 20;
      const ny = y / 5;
      const distance = Math.hypot(nx - 0.5, ny - 0.5);
      let amount;
      if (mode === 0) amount = (Math.sin(distance * 20 - phase * 12) + 1) / 2;
      else if (mode === 1) amount = Math.max(0, 1 - Math.hypot(nx - ((phase * 1.4) % 1), ny - 0.5) * 5);
      else if (mode === 2) amount = (Math.sin(phase * 8 + x * 0.7) + 1) / 2;
      else if (mode === 3) amount = (Math.sin((nx + ny + phase) * 16) + 1) / 2;
      else if (mode === 4) amount = Math.max(0, Math.sin((phase + distance) * Math.PI * 4));
      else if (mode === 5 || mode === 6 || mode === 7) amount = ((x + y * (mode - 4) + Math.floor(phase * 21)) % 21) / 20;
      else if (mode === 8) amount = (Math.sin(nx * 10 + phase * 10) + Math.sin(ny * 8 - phase * 8) + 2) / 4;
      else if (mode === 9) amount = ((x * 3 + y * 5 + frameIndex * 2) % 17) / 16;
      else if (mode === 10) amount = Math.max(0, 1 - Math.abs(Math.sin((nx + phase) * 16)) * 2);
      else if (mode === 11) amount = 0.96;
      else if (mode === 12) amount = (Math.sin((nx - ny + phase) * 18) + 1) / 2;
      else if (mode === 13) amount = Math.max(0, 1 - Math.abs(distance - ((phase * 1.8) % 1)) * 8);
      else if (mode === 14) amount = ((Math.sin(x * 1.7 + frameIndex) + Math.sin(y * 3.1 - frameIndex)) + 2) / 4;
      else if (mode === 15) amount = Math.min(1, distance * 1.8 + Math.sin(phase * 8) * 0.2);
      else if (mode === 16) amount = ((x < 7 ? 0 : x < 14 ? 0.5 : 1) + (y % 2) * 0.15 + phase) % 1;
      else if (mode === 17) amount = (Math.atan2(ny - 0.5, nx - 0.5) / (Math.PI * 2) + phase + 1) % 1;
      else if (mode === 18) amount = Math.max(0, 1 - Math.abs(distance - ((phase * 0.8) % 1)) * 12);
      else amount = ((x + frameIndex) % 21) < 3 ? 0.7 : 0.05;
      return blendRgb(first, second, Math.max(0, Math.min(1, amount))).map(channel => Math.round(channel));
    });
  });
}

function createPresetScene([name, original, colors, mode]) {
  return { id: `preset-${mode}`, name, original, kind: 'Preset', colors, presetFile: `preset-${mode.toString().padStart(2, '0')}`, frames: buildPresetFrames(mode, colors) };
}

function readStoredJson(key, fallback) {
  try {
    const data=JSON.parse(localStorage.getItem(key));
    if(data===null||(fallback!==null&&(typeof data!==typeof fallback||Array.isArray(data)!==Array.isArray(fallback))))return fallback;
    return data;
  }catch{return fallback;}
}

let saveRevision=0;
async function persistUserContent() {
  const revision=++saveRevision;
  try{
    localStorage.setItem('fifine-favorite-scenes',JSON.stringify(state.favorites));
    const custom=state.scenes.filter(s=>s.kind==='Custom');
    await mediaStore(undefined,undefined,custom);
    if(saveRevision===revision)setText('#sceneSavedMark','Saved');
    return true;
  }catch(error){
    setText('#sceneSavedMark','Not saved');
    setText('#connectionText',String(error));
    return false;
  }
}

function persistLightSettings() {
  localStorage.setItem('fifine-color-mode', state.colorMode);
  localStorage.setItem('fifine-direction', state.direction);
  localStorage.setItem('fifine-animation-mode', LightStudio.generated() ? 'ambient' : state.animationMode);
  localStorage.setItem('fifine-preview-layout', state.previewLayout);
  localStorage.setItem('fifine-loop-mode', state.loopMode);
  localStorage.setItem('fifine-frame-rate', String(state.frameRate));
  localStorage.setItem('fifine-sync-devices', state.syncDevices ? '1' : '0');
}

const state = {
  devices: [],
  selected: 'am8t',
  selectedDevices: readStoredJson('fifine-selected-devices', []),
  scenes: [...PRESET_META.map(createPresetScene), ...readStoredJson('fifine-custom-scenes', []).filter(s=>s&&Array.isArray(s.colors)&&Array.isArray(s.frames))],
  media: readStoredJson('fifine-media', []),
  favorites: readStoredJson('fifine-favorite-scenes', []),
  activeScene: null,
  playing: true,
  source: 'effect',
  libraryFilter: 'all',
  theme: localStorage.getItem('fifine-theme') || 'graphite',
  colorMode: localStorage.getItem('fifine-color-mode') || 'original',
  direction: localStorage.getItem('fifine-direction') || 'horizontal',
  eqChannel: 'Music',
  eqByChannel: null,
  previewFrame: 0,
  audioReactive: false,
  audioLevel: 0,
  audioContext: null,
  audioAnalyser: null,
  audioSource: null,
  mediaImport: null,
  editorFrameIndex: 0,
  animationMode: localStorage.getItem('fifine-animation-mode') || 'ambient',
  previewLayout: localStorage.getItem('fifine-preview-layout') || 'auto',
  loopMode: localStorage.getItem('fifine-loop-mode') || 'loop',
  frameRate: Math.max(10, Math.min(240, Number(localStorage.getItem('fifine-frame-rate')) || 60)),
  syncDevices: localStorage.getItem('fifine-sync-devices') !== '0',
  history: [],
  future: [],
  density:45, spread:55,
  transformedFrames: null,
  transformedSignature: '',
  eqPoints: [
    { filter_type: 1, frequency: 80, q: 1.2, gain: 0 },
    { filter_type: 1, frequency: 1000, q: 1.2, gain: 0 },
    { filter_type: 1, frequency: 8000, q: 1.2, gain: 0 },
  ],
};
state.eqPoints = readStoredJson('fifine-eq-Music', state.eqPoints);

function selectedDevice() { return state.devices.find(device => device.id === state.selected); }
function hardwareMixerReady(device=selectedDevice()) { return device?.profile_id==='am8-pro' && device.status==='connected'; }
function isFifineDevice(device) { return Boolean(device?.profile_id && device.profile_id !== 'unknown' && device.profile_id !== 'generic-21x6'); }
function activeDevices() { const selected = state.selectedDevices.map(id=>state.devices.find(d=>d.id===id)).filter(Boolean); return selected.length ? selected : (selectedDevice() ? [selectedDevice()] : []); }
function deviceGeometry(device = selectedDevice()) { return DEVICE_GEOMETRY[device?.profile_id] || [6, 21]; }
function previewGeometry() {
  if (state.previewLayout === 'wide') return [12, 32];
  if (state.previewLayout === 'source') return [6, 21];
  if (state.previewLayout === 'strip') return [1, Math.max(48, deviceGeometry()[0] * deviceGeometry()[1])];
  const [rows, columns] = deviceGeometry();
  return rows === 1 ? [1, Math.max(48, columns)] : [12, 32];
}
function pushHistory(scene = state.activeScene) {
  if (!scene?.frames?.length) return;
  state.transformedSignature = '';
  state.history.push({ sceneId: scene.id, index: state.editorFrameIndex, frames: scene.frames.slice(), frameDurations: [...(scene.frameDurations || [])] });
  if (state.history.length > 40) state.history.shift();
  state.future = [];
  setText('#sceneSavedMark', 'Editing');
}
function restoreHistory(target, direction) {
  const source = direction === 'undo' ? state.history : state.future;
  const destination = direction === 'undo' ? state.future : state.history;
  const snapshot = source.pop();
  if (!snapshot || snapshot.sceneId !== target.id) return false;
  destination.push({ sceneId: target.id, index: state.editorFrameIndex, frames: target.frames.slice(), frameDurations: [...(target.frameDurations || [])] });
  target.frames = snapshot.frames;
  target.frameDurations = [...(snapshot.frameDurations || Array.from({ length: target.frames.length }, () => 100))];
  state.editorFrameIndex = Math.min(snapshot.index, target.frames.length - 1);
  state.transformedSignature = '';
  persistUserContent();
  renderFrameEditor();
  renderStagePreview();
  renderLibrary();
  return true;
}
function currentColors() { return state.activeScene?.colors || [$('#primaryColor')?.value || '#a9c6d6', $('#secondaryColor')?.value || '#74899d']; }
function currentSourceScene() {
  if (state.source === 'media' && (state.activeScene?.kind === 'GIF' || state.activeScene?.kind === 'MP4')) return state.activeScene;
  if (state.source === 'media') return state.media[0] || state.activeScene;
  return state.activeScene;
}
function sourceFrames() {
  const colors = currentColors();
  if (state.source === 'solid') return [Array.from({ length: 126 }, () => hexRgb(colors[0]))];
  return currentSourceScene()?.frames || [];
}
function updateCapability() {
  const device = selectedDevice();
  const supported = hardwareMixerReady(device);
  setText('#deviceCapability', supported ? device.name : 'Requires AM8 Pro');
  document.querySelectorAll('.device-controls button, #sendEq, [data-mixer-command]')
    .forEach(button => { button.disabled = !supported; });
  setText('#mixerDevice', device?.name || 'No device selected');
  setText('#hardwareName',supported?'AM8 Pro':'Preview');
  setText('#mixerHint',supported?'AM8 Pro · USB':'Hardware preview');
  setText('#mixerStatus', supported ? 'Volume changes are sent immediately. Values reflect the slider settings.' : 'Local preview · Hardware controls require AM8 Pro.');
  setText('#eqTarget', supported ? device.name : 'Preview · Send requires AM8 Pro');
  if (ready && $('[data-view-panel=profiles].active')) StudioProfiles.paint();
  const targets = activeDevices();
  setText('#applyButton', targets.length > 1 ? `Apply to ${targets.length} devices` : 'Apply to device');
  $('#applyButton').title = targets.map(target => target.name).join(', ');
  const geometry = deviceGeometry(device);
  const preview = previewGeometry();
  setText('#stageFormat', `${preview[1]} × ${preview[0]} preview · ${geometry[1]} × ${geometry[0]} device`);
  setText('#deviceSyncStatus', `${activeDevices().length} ${activeDevices().length === 1 ? 'device' : 'devices'}`);
}

function applyTheme(theme) {
  const allowed = ['graphite', 'violet', 'ocean', 'ember', 'midnight', 'mint', 'rose'];
  state.theme = allowed.includes(theme) ? theme : 'graphite';
  document.documentElement.dataset.theme = state.theme;
  localStorage.setItem('fifine-theme', state.theme);
  document.querySelectorAll('.theme-option').forEach(option => option.classList.toggle('selected', option.dataset.theme === state.theme));
  setText('#themeStatus', state.theme[0].toUpperCase() + state.theme.slice(1));
}

function selectView(view) {
  document.querySelectorAll('.view-panel').forEach(panel => panel.classList.toggle('active', panel.dataset.viewPanel === view));
  document.querySelectorAll('.rail-icon').forEach(button => button.classList.toggle('active', button.dataset.view === view));
  $('.main-panel').scrollTop = 0;
  if (view === 'devices') renderDevicesPanel();
  if (view === 'profiles') { StudioProfiles.paint(); Automation.tab(false); }
  if (view === 'home') renderHome();
  if(view==='media')StudioMedia.render();else StudioMedia.stop();
  WindowsMixer.visible(view==='mixer');
  VoiceStudio.visible(view);
  LiveSync.visible(view);
  Soundboard.visible(view);
  if (view === 'studio') {renderStagePreview(); renderFrameEditor();} else LightStudio.stop();
  setText('#connectionText', $(`.rail-icon[data-view="${view}"] span`).textContent);
}

function renderDevicesPanel() {
  const root = $('#devicesPanelGrid');
  if (!root) return;
  const devices = state.devices.filter(isFifineDevice);
  updateCapability();
  setText('#deviceCount', `${devices.length} ${devices.length === 1 ? 'device' : 'devices'}`);
  setText('#deviceSummary', devices.some(device => device.status === 'connected') ? 'HID devices ready for control' : 'Preview devices available until hardware is connected');
  root.innerHTML = devices.length ? devices.map(device => `<article class="device-panel-card${device.id === state.selected ? ' selected' : ''}"><label class="device-check"><input type="checkbox" data-device-check="${device.id}" ${state.selectedDevices.includes(device.id) ? 'checked' : ''}><span></span></label><div class="device-panel-icon">${deviceImage(device.profile_id) ? `<img src="${deviceImage(device.profile_id)}" alt="">` : '◉'}</div><div class="device-panel-copy"><strong></strong><small>${device.profile_id} · ${device.status === 'connected' ? 'Connected' : 'Preview'}</small><small>${device.vendor_id ? `VID ${device.vendor_id.toString(16).padStart(4, '0')} · PID ${device.product_id.toString(16).padStart(4, '0')} · interface ${device.interface_number}` : 'Preview profile'} · ${(device.capabilities || ['rgb']).join(', ')}</small></div><button class="button subtle" data-device-select="${device.id}">${device.id === state.selected ? 'Selected' : 'Select'}</button></article>`).join('') : '<div class="empty-library">No FIFINE devices detected.</div>';
  root.querySelectorAll('.device-panel-copy strong').forEach((el,i)=>{el.textContent=devices[i].name;});
  root.querySelectorAll('[data-device-check]').forEach(input => { input.onchange = event => { const id = event.target.dataset.deviceCheck; state.selectedDevices = event.target.checked ? [...new Set([...state.selectedDevices, id])] : state.selectedDevices.filter(item => item !== id); localStorage.setItem('fifine-selected-devices', JSON.stringify(state.selectedDevices)); renderDevicesPanel(); }; });
  root.querySelectorAll('[data-device-select]').forEach(button => {button.onclick=()=>chooseDevice(button.dataset.deviceSelect);});
}

function renderDevices() {
  const root = $('#deviceList');
  root.innerHTML = '';
  state.devices.filter(isFifineDevice).forEach(device => {
    const button = document.createElement('button');
    button.className = `device-chip${device.id === state.selected ? ' selected' : ''}`;
    button.title = device.name;
    button.setAttribute('aria-label', device.name);
    button.setAttribute('aria-pressed', String(device.id === state.selected));
    button.dataset.status = device.status;
    const status = device.status === 'preview' ? 'Preview device' : 'Connected';
    button.innerHTML = `<span class="device-icon">${deviceImage(device.profile_id) ? `<img src="${deviceImage(device.profile_id)}" alt="">` : '◉'}</span><span><strong></strong><small>${status}</small></span>`;
    button.querySelector('strong').textContent = device.name;
    button.onclick = () => chooseDevice(device.id);
    root.appendChild(button);
  });
  updateCapability();
  if ($('[data-view-panel=home].active')) renderHome();
}

const EQ_BOUNDS = { frequency: [20, 20000], q: [0.1, 20], gain: [-24, 24] };
const EQ_TYPES = ['lowshelf', 'peaking', 'highshelf'];
const eqPosition = frequency => Math.log10(frequency / 20) / 3;
const eqY = gain => 50 - Math.max(-24, Math.min(24, gain)) / 48 * 100;
let eqAudioContext;

function sanitizeEqBands(bands) {
  if (!Array.isArray(bands)) return [];
  return bands.filter(point => point && typeof point === 'object').slice(0, 10).map(point => {
    const band = { filter_type: EQ_TYPES[point.filter_type] ? Number(point.filter_type) : 1 };
    for (const [key, [min, max]] of Object.entries(EQ_BOUNDS)) {
      const value = Number.isFinite(point[key]) ? point[key] : { frequency: 1000, q: 1, gain: 0 }[key];
      band[key] = Math.max(min, Math.min(max, value));
    }
    return band;
  });
}

function saveEqBands() {
  state.eqByChannel[state.eqChannel] = state.eqPoints;
  if(!selectedDevice())localStorage.setItem('fifine-eq-'+state.eqChannel,JSON.stringify(state.eqPoints));
  EqEditor.remember();
  VoiceStudio.syncEQ();
  StudioProfiles.rememberAudio();
}

function updateEqMarker(marker, point) {
  marker.style.left = `${eqPosition(point.frequency) * 100}%`;
  marker.style.top = `${eqY(point.gain)}%`;
  marker.title = `${Math.round(point.frequency)} Hz · ${point.gain.toFixed(1)} dB`;
}

function renderEqRows() {
  const root = $('#eqRows');
  if (!root) return;
  root.innerHTML = '';
  state.eqPoints.forEach((point, index) => {
    const row = document.createElement('div');
    row.className = 'eq-row';
    row.innerHTML = `<span class="eq-index">${index + 1}</span><select data-eq="filter_type"><option value="1" ${point.filter_type === 1 ? 'selected' : ''}>Peak</option><option value="0" ${point.filter_type === 0 ? 'selected' : ''}>Low shelf</option><option value="2" ${point.filter_type === 2 ? 'selected' : ''}>High shelf</option></select><input data-eq="frequency" type="number" min="20" max="20000" step="1" value="${point.frequency}" aria-label="Frequency"><input data-eq="q" type="number" min="0.1" max="20" step="0.1" value="${point.q}" aria-label="Q"><input data-eq="gain" type="number" min="-24" max="24" step="0.1" value="${point.gain}" aria-label="Gain"><button class="eq-remove" data-index="${index}" aria-label="Remove band">×</button>`;
    row.querySelectorAll('[data-eq]').forEach(input => {
      input.onchange = () => {
        const key = input.dataset.eq;
        if (key === 'filter_type') {
          point.filter_type = Number(input.value);
        } else if (Number.isFinite(input.valueAsNumber)) {
          const [min, max] = EQ_BOUNDS[key];
          point[key] = Math.max(min, Math.min(max, input.valueAsNumber));
        }
        saveEqBands();
        input.value = point[key];
        updateEqMarker($('#eqPlot').querySelectorAll('.eq-point')[index], point);
        renderEqCurve();
      };
    });
    row.querySelector('.eq-remove').onclick = () => {
      state.eqPoints.splice(index, 1);
      saveEqBands();
      renderEqRows();
    };
    const qInput=row.querySelector('[data-eq=q]');
    qInput.disabled=point.filter_type!==1;
    row.querySelector('select').addEventListener('change',()=>{qInput.disabled=point.filter_type!==1;});
    root.appendChild(row);
  });
  setText('#bandCount', `${state.eqPoints.length} / 10 bands`);
  if (!state.eqPoints.length) root.textContent = 'No bands. Add a band or choose a preset.';
  $('#addEqPoint').disabled = state.eqPoints.length >= 10;
  renderEqGraph();
  EqEditor.sync();
}

function eqResponse(bands, samples, scale = 1) {
  eqAudioContext ??= new OfflineAudioContext(1, 128, 48000);
  const frequencies = Float32Array.from({ length: samples }, (_, index) => 20 * 1000 ** (index / (samples - 1)));
  const gains = new Float64Array(samples);
  const magnitude = new Float32Array(samples);
  const phase = new Float32Array(samples);
  const filter = eqAudioContext.createBiquadFilter();
  for (const point of bands) {
    filter.type = EQ_TYPES[point.filter_type];
    filter.frequency.value = point.frequency;
    filter.Q.value = point.q;
    filter.gain.value = point.gain;
    filter.getFrequencyResponse(frequencies, magnitude, phase);
    for (let index = 0; index < samples; index += 1) {
      gains[index] += 20 * Math.log10(magnitude[index]);
    }
  }
  const points = Array.from(gains, (gain, index) => {
    const x = index / (samples - 1) * 100;
    return `${index ? 'L' : 'M'} ${x.toFixed(2)} ${eqY(gain * scale).toFixed(2)}`;
  });
  return points.join(' ');
}

function renderEqCurve() {
  const d = eqResponse(state.eqPoints, 240);
  $('#eqCurvePath').setAttribute('d', d);
  $('#eqArea').setAttribute('d', d + ' L100 100 H0 Z');
  document.querySelectorAll('[data-eq-preset]').forEach(button => {
    const active = JSON.stringify(EQ_PRESETS[button.dataset.eqPreset]) === JSON.stringify(state.eqPoints);
    button.setAttribute('aria-pressed', String(active));
  });
}

function bandColor(index) {
  return ['var(--accent)', '#89aaff', '#c4a0ff', '#f093d1', '#ffb28e', '#81e1b5'][index % 6];
}

function renderEqGraph() {
  const graph = $('#eqPlot');
  if (!graph) return;
  graph.querySelectorAll('.eq-point').forEach(point => point.remove());
  renderEqCurve();
  state.eqPoints.forEach((point, index) => {
    const marker = document.createElement('span');
    marker.className = 'eq-point';
    marker.textContent = index + 1;
    const band = $('#eqRows').children[index];
    band.style.setProperty('--band', bandColor(index));
    marker.style.setProperty('--band', bandColor(index));
    marker.tabIndex = 0;
    marker.setAttribute('aria-label', `Band ${index+1}. Use arrows for frequency and gain`);
    const focusBand = active => {
      band.classList.toggle('highlight', active);
      marker.classList.toggle('highlight', active);
      setText('#eqReadout',active?marker.title:'');
    };
    for (const el of [marker, band]) {
      el.onfocusin = el.onpointerenter = () => focusBand(true);
      el.onfocusout = el.onpointerleave = () => focusBand(false);
    }
    marker.onkeydown = event => {
      if (!['ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(event.key)) return;
      event.preventDefault();
      const horizontal = ['ArrowLeft','ArrowRight'].includes(event.key);
      const sign = ['ArrowUp','ArrowRight'].includes(event.key) ? 1 : -1;
      const field = band.querySelector(horizontal ? '[data-eq=frequency]' : '[data-eq=gain]');
      field.value = horizontal ? point.frequency + sign * Math.max(1, Math.round(point.frequency * .02))
        : (point.gain + sign * .5).toFixed(1);
      field.onchange();
    };
    updateEqMarker(marker, point);
    marker.onpointerdown = event => {
      if (event.button !== 0) return;
      event.preventDefault();
      marker.setPointerCapture(event.pointerId);
    };
    marker.onpointermove = event => {
      if (!marker.hasPointerCapture(event.pointerId)) return;
      const rect = graph.getBoundingClientRect();
      const position = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
      const gain = Math.max(-24, Math.min(24, (0.5 - (event.clientY - rect.top) / rect.height) * 48));
      point.frequency = Math.round(20 * 1000 ** position);
      point.gain = Math.round(gain * 10) / 10;
      const row = $('#eqRows').children[index];
      row.querySelector('[data-eq="frequency"]').value = point.frequency;
      row.querySelector('[data-eq="gain"]').value = point.gain;
      updateEqMarker(marker, point);
      setText('#eqReadout',marker.title);
      renderEqCurve();
    };
    marker.onlostpointercapture = saveEqBands;
    graph.appendChild(marker);
  });
}

function sceneStill(frames) {
  let frame = frames.at(0), best = -1;
  for (let n = 0; n < frames.length; n += Math.ceil(frames.length / 16)) {
    const score = frames.at(n).reduce((sum, pixel) => sum + Math.max(...pixel), 0);
    if (score > best) { best = score; frame = frames.at(n); }
  }
  return frame;
}

function drawSceneTile(thumb, scene) {
  if (!scene.frames?.length) return;
  const canvas = document.createElement('canvas');
  canvas.width = 252;
  canvas.height = 72;
  const ctx = canvas.getContext('2d');
  sceneStill(scene.frames).forEach((pixel, index) => {
    ctx.fillStyle = rgbHex(pixel);
    ctx.fillRect(index % 21 * 12, Math.floor(index / 21) * 12, 11, 11);
  });
  thumb.prepend(canvas);
}

function renderLibrary() {
  const root = $('#libraryGrid');
  root.innerHTML = '';
  const search = ($('#librarySearch').value || '').toLowerCase();
  const scenes = [...state.scenes, ...state.media].filter(scene => {
    if (state.libraryFilter === 'favorites') return state.favorites.includes(scene.id);
    if (state.libraryFilter === 'media') return ['GIF','MP4'].includes(scene.kind);
    return state.libraryFilter === 'all' || scene.kind === 'Custom';
  });
  const matches = scenes.filter(scene => `${scene.name} ${scene.original || ''}`.toLowerCase().includes(search));
  if (!matches.length) {
    const message = document.createElement('div');
    message.className = 'empty-library';
    message.textContent = search ? 'No matching scenes. Try another name.' : state.libraryFilter === 'favorites' ? 'Star a scene to keep it here.' : 'No scenes in this collection.';
    root.appendChild(message);
    return;
  }
  matches.forEach(scene => {
    const card = document.createElement('article');
    card.className = `scene-card${scene === state.activeScene ? ' selected' : ''}`;
    const favorite = state.favorites.includes(scene.id);
    card.innerHTML = '<div class="scene-thumb"><button class="scene-favorite" aria-label="Favorite">★</button></div><strong></strong><small></small>';
    const thumb = card.querySelector('.scene-thumb');
    if (/^data:image\/jpeg;base64,/.test(scene.poster)) {
      const poster = document.createElement('img');
      poster.src = scene.poster;
      poster.alt = '';
      thumb.prepend(poster);
    } else {
      drawSceneTile(thumb, scene);
    }
    card.tabIndex = 0;
    card.onkeydown = event => {
      if (event.target === card && ['Enter',' '].includes(event.key)) {
        event.preventDefault();
        selectScene(scene);
        $('#playButton').focus();
      }
    };
    card.querySelector('strong').textContent = scene.name;
    const count = scene.frames?.length || 0;
    card.querySelector('small').textContent = `${scene.kind || 'Media'} · ${count} ${count === 1 ? 'frame' : 'frames'}`;
    card.title = scene.name;
    const favoriteButton = card.querySelector('.scene-favorite');
    favoriteButton.classList.toggle('active', favorite);
    favoriteButton.setAttribute('aria-pressed', String(favorite));
    card.onclick = () => selectScene(scene);
    card.ondblclick = event => {
      if (event.target.closest('button')) return;
      const name = window.prompt('Scene name', scene.name);
      if (!name?.trim()) return;
      scene.name = name.trim();
      if (state.media.includes(scene)) mediaStore(state.media).catch(error=>setText('#connectionText',String(error)));
      persistUserContent();
      renderLibrary();
      renderScheduleScenes();
      updateStageColors();
    };
    favoriteButton.onclick = event => {
      event.stopPropagation();
      state.favorites = favorite ? state.favorites.filter(id => id !== scene.id) : [...state.favorites, scene.id];
      persistUserContent();
      renderLibrary();
    };
    root.appendChild(card);
  });
}

function renderScheduleScenes() {
  const select = $('#scheduleScene');
  if (!select) return;
  const previous = select.value;
  select.replaceChildren(...[...state.scenes, ...state.media].map(scene => new Option(scene.name, scene.id)));
  if ([...select.options].some(option => option.value === previous)) select.value = previous;
}

async function runSchedule() {
  if ($('#studioConfirm').open || StudioProfiles.merging()) return;
  if (localStorage.getItem('fifine-schedule-enabled') !== '1' || state.sendingScene || Automation.paused()) return;
  const time = localStorage.getItem('fifine-schedule-time') || $('#scheduleTime')?.value || '20:00';
  const now = new Date();
  const current = `${now.getHours().toString().padStart(2, '0')}:${now.getMinutes().toString().padStart(2, '0')}`;
  if (current !== time || localStorage.getItem('fifine-schedule-last') === `${now.toDateString()} ${time}`) return;
  const id = localStorage.getItem('fifine-schedule-scene');
  const scene = [...state.scenes, ...state.media].find(item => item.id === id);
  if (!scene) return;
  localStorage.setItem('fifine-schedule-last', `${now.toDateString()} ${time}`);
  // Legacy daily schedule retains its current selection without replacing an open draft.
  const media=['GIF','MP4'].includes(scene.kind);
  const draft={...snapshot(),scene:id,source:media?'media':'effect',colors:scene.colors||currentColors()};
  if(LightStudio.generated()||media)draft.animationMode='ambient';
  if(media){draft.colorMode='original';draft.direction='horizontal';}
  await sendLighting(activeDevices(),draft,scene);
}

function renderHome() {
  const device = selectedDevice();
  const connected = device?.status === 'connected';
  const [rows, columns] = deviceGeometry(device);
  const scene = currentSourceScene();
  const solid = state.source === 'solid';
  const kind = LightStudio.generated() ? 'FX' : solid ? 'Solid' : scene?.kind || 'Custom';
  const name = LightStudio.generated() ? LightStudio.title() : solid ? currentColors()[0].toUpperCase() : scene?.name || 'Custom scene';
  setText('#homeSceneName', name);
  $('#homeSceneName').title = name;
  setText('#homeSceneMeta', `${kind} · ${columns} × ${rows} RGB`);
  setText('#homeDeviceName', device?.name || 'No device');
  setText('#homeDeviceStatus', connected ? 'Connected and ready for control.' : device ? 'Preview device selected.' : 'Connect a FIFINE device to begin.');
  $('#homeDeviceStatus').classList.toggle('connected', connected);
  setText('#homeSignalStatus', connected ? 'Preview and HID playback are ready.' : 'Local preview only.');
  setText('#homeFps', `${state.frameRate} FPS`);
  const brightness = Number($('#brightness').value);
  $('#homeBrightness').value = brightness;
  setText('#homeBrightnessText', `${brightness}%`);

  const image = $('#homeDeviceImage');
  const src = deviceImage(device?.profile_id);
  image.hidden = !src;
  if (src && image.getAttribute('src') !== src) image.src = src;
  const arm = ['freqchip-hid', 'bm38'].includes(device?.profile_id);
  const mic = arm && state.devices.find(item => ['am8-pro', 'am8t'].includes(item.profile_id) && item.status === device.status);
  $('#armMic').hidden = !mic;
  image.parentElement.classList.toggle('rig', Boolean(mic));
  if (mic) {
    const micSrc = deviceImage(mic.profile_id);
    if ($('#armMic').getAttribute('src') !== micSrc) $('#armMic').src = micSrc;
  }

  const poster = $('#homePoster');
  const showPoster = !LightStudio.generated() && !solid && state.colorMode === 'original' && state.animationMode !== 'rainbow' && /^(GIF|MP4)$/.test(kind)
    && /^data:image\/jpeg;base64,/.test(scene?.poster);
  poster.hidden = !showPoster;
  if (showPoster && poster.getAttribute('src') !== scene.poster) poster.src = scene.poster;
  const art = $('#homeArtwork');
  art.hidden = showPoster;
  if (showPoster) return;
  const frames = getTransformedFrames();
  const ctx = art.getContext('2d');
  ctx.clearRect(0, 0, art.width, art.height);
  if (!frames.length) return;
  sceneStill(frames).forEach((pixel, index) => {
    ctx.fillStyle = rgbHex(pixel);
    ctx.beginPath();
    ctx.roundRect(index % 21 * 16, Math.floor(index / 21) * 16, 14, 14, 3);
    ctx.fill();
  });
}

function mediaPoster(source) {
  const canvas = document.createElement('canvas');
  canvas.width = 320;
  canvas.height = Math.max(1, Math.min(480, Math.round(320 *
    (source.displayHeight || source.videoHeight) / (source.displayWidth || source.videoWidth))));
  canvas.getContext('2d').drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', 0.8);
}

function updateStageColors() {
  const colors = currentColors();
  const stage = $('#visualStage');
  if (!stage) return;
  stage.style.setProperty('--stage-primary', colors[0]);
  stage.style.setProperty('--stage-secondary', colors[1]);
  $('#primaryColor').value = colors[0];
  $('#secondaryColor').value = colors[1];
  setText('#primaryColorValue', colors[0].toUpperCase());
  setText('#secondaryColorValue', colors[1].toUpperCase());
  if ($('#colorMode')) $('#colorMode').value = state.colorMode;
  if ($('#directionSelect')) $('#directionSelect').value = state.direction;
  if ($('#animationSelect')) $('#animationSelect').value = state.animationMode;
  if ($('#previewLayout')) $('#previewLayout').value = state.previewLayout;
  if ($('#loopMode')) $('#loopMode').value = state.loopMode;
  if ($('#frameRate')) $('#frameRate').value = state.frameRate;
  setText('#frameRateValue', `${state.frameRate} FPS`);
  setText('#fpsLabel', `${state.frameRate} FPS`);
  setText('#homeFps', `${state.frameRate} FPS`);
  if ($('#syncDevicesToggle')) $('#syncDevicesToggle').checked = state.syncDevices;
  setText('#sceneName', state.activeScene?.name || 'Custom scene');
  setText('#activeEffectLabel', state.source === 'solid' ? 'Solid' : currentSourceScene()?.kind || 'Custom effect');
  LightStudio.sync();
  if ($('[data-view-panel=home].active')) renderHome();
  renderStagePreview();
}

function scaleFrame(frame, factor) {
  return frame.map(pixel => pixel.map(channel => Math.max(0, Math.min(255, Math.round(channel * factor)))));
}

// Avoid materializing every RGB pixel just to show one transformed video frame.
function mapPixelsByFrame(frames,transform) {
  if(frames.length<512)return frames.map(transform);
  const out=new Array(frames.length);
  for(let i=0;i<frames.length;i++){
    Object.defineProperty(out,i,{enumerable:true,get:()=>transform(frames[i],i)});
  }
  return out;
}

function applyAnimationFrames(frames) {
  if (!frames.length) return frames;
  if (state.animationMode === 'static') return [frames[0]];
  if (frames.length===1 && ['breathing','rainbow','chase'].includes(state.animationMode)) frames=Array(180).fill(frames[0]);
  if (state.animationMode === 'breathing') {
    return mapPixelsByFrame(frames,(frame, index) => {
      const phase = (Math.sin(index / Math.max(1, frames.length) * Math.PI * 2) + 1) / 2;
      const factor = 0.25 + phase * 0.75;
      return scaleFrame(frame, factor);
    });
  }
  if (state.animationMode === 'rainbow') {
    return mapPixelsByFrame(frames,(frame, index) => {
      const phase = index / Math.max(1, frames.length) * 360;
      return frame.map((pixel, pixelIndex) => {
        const intensity = Math.max(pixel[0], pixel[1], pixel[2]) / 255;
        return hslToRgb((phase + pixelIndex * 3) % 360, 0.82, Math.max(0.18, intensity * 0.5)).map(Math.round);
      });
    });
  }
  if (state.animationMode === 'chase') {
    return mapPixelsByFrame(frames,(frame, index) => {
      const offset = (index * 2) % frame.length;
      return [...frame.slice(offset), ...frame.slice(0, offset)];
    });
  }
  return frames;
}

function applyLoopMode(frames) {
  if (state.loopMode === 'once') return frames.slice(0, Math.max(1, frames.length));
  if (state.loopMode === 'pingpong' && frames.length > 1) return [...frames, ...frames.slice(1, -1).reverse()];
  return frames;
}

function expandFrameDurations(frames,sourceDurations=currentSourceScene()?.frameDurations || []) {
  const fps = Math.max(1, Math.min(240, state.frameRate));
  const speed = Math.max(0.25, Number($('#speed')?.value || 100) / 100);
  // Match Rust playback on a cumulative timeline. Keep one slot per source frame.
  const sequence = applyLoopMode(Array.from({length:frames.length},(_,i)=>i));
  let total = 0;
  const ends = sequence.map(i=>total+=(Number(sourceDurations[i]) || 1000/fps)/speed);
  return {
    length: Math.max(1,Math.ceil(total*fps/1000 - 1e-8)),
    at(tick) {
      const ms = tick*1000/fps;
      let start=0, end=ends.length;
      while(start<end){
        const mid=(start+end)>>>1;
        if(ends[mid]<=ms) start=mid+1;
        else end=mid;
      }
      return frames[sequence[Math.min(start,ends.length-1)]];
    }
  };
}

function getTransformedFrames() {
  const scene = state.activeScene;
  if (scene && LightStudio.generated()){
    const data=LightStudio.preview();
    if(!data)return [];
    const key=data.key+'|'+state.loopMode+'|'+$('#speed').value+'|'+state.frameRate;
    if(state.transformedSignature!==key){
      state.transformedFrames=expandFrameDurations(data.frames,data.frames.map(()=>3000/data.frames.length));
      state.transformedSignature=key;
    }
    return state.transformedFrames;
  }
  const count = state.source === 'solid' ? 1 : currentSourceScene()?.frames?.length;
  if (!scene || !count) return [];
  const signature = `${scene.id}|${state.source}|${state.colorMode}|${state.direction}|${state.animationMode}|${state.loopMode}|${state.frameRate}|${count}|${$('#speed').value}|${scene.colors.join(',')}`;
  if (state.transformedSignature !== signature) {
    const frames=applyAnimationFrames(transformSceneFrames(sourceFrames()));
    const timing=count===1 && frames.length>1 ? Array(frames.length).fill(1000/60) : undefined;
    state.transformedFrames=expandFrameDurations(frames,timing);
    state.transformedSignature = signature;
  }
  return state.transformedFrames;
}

function setSourceTab(source) {
  state.source = source;
  document.querySelectorAll('[data-source]').forEach(item => item.classList.toggle('selected', item.dataset.source === source));
}

function selectScene(scene) {
  LightStudio.stop();
  if(ready && LightStudio.generated())state.animationMode='ambient';
  if(ready && ['GIF','MP4'].includes(scene.kind)){
    state.animationMode='ambient';
    state.colorMode='original';
    state.direction='horizontal';
  }
  if (!scene.colors) scene.colors = ['#a9c6d6', '#74899d'];
  if (!Array.isArray(scene.frameDurations) || scene.frameDurations.length !== scene.frames?.length) scene.frameDurations = Array.from({ length: scene.frames?.length || 1 }, () => 100);
  setSourceTab(['GIF', 'MP4'].includes(scene.kind) ? 'media' : 'effect');
  state.activeScene = scene;
  remember();
  state.previewFrame = 0;
  state.editorFrameIndex = 0;
  state.history = [];
  state.future = [];
  setText('#sceneSavedMark', 'Saved');
  state.transformedSignature = '';
  updateStageColors();
  renderLibrary();
  renderFrameEditor();
}

function ensureEditableScene() {
  if (!state.activeScene) return null;
  if (state.activeScene.kind === 'Custom') return state.activeScene;
  const copy = {
    ...state.activeScene,
    colors: [...state.activeScene.colors],
    presetFile: undefined,
    poster: undefined,
    id: 'custom-'+crypto.randomUUID(),
    name: `${state.activeScene.name} copy`,
    kind: 'Custom',
    frames: state.activeScene.frames.slice(),
    frameDurations: [...(state.activeScene.frameDurations || state.activeScene.frames.map(() => 100))],
  };
  state.scenes.unshift(copy);
  renderScheduleScenes();
  setSourceTab('effect');
  state.activeScene = copy;
  remember();
  state.editorFrameIndex = Math.min(state.editorFrameIndex,copy.frames.length-1);
  persistUserContent();
  renderLibrary();
  updateStageColors();
  return copy;
}

function renderFrameEditor(full=true) {
  const canvas = $('#frameEditorCanvas');
  const scene = state.activeScene;
  if (!canvas || !scene?.frames?.length) return;
  state.editorFrameIndex = Math.max(0, Math.min(scene.frames.length - 1, state.editorFrameIndex));
  if (full || document.activeElement!==$('#frameIndex')) $('#frameIndex').value = state.editorFrameIndex + 1;
  if (full || document.activeElement!==$('#frameDuration')) $('#frameDuration').value = Number((scene.frameDurations?.[state.editorFrameIndex] || 100).toFixed(3));

  const context = canvas.getContext('2d');
  const width = canvas.clientWidth || 840;
  const height = canvas.clientHeight || 210;
  const ratio = window.devicePixelRatio || 1;
  if(canvas.width!==Math.round(width*ratio))canvas.width=Math.round(width*ratio);
  if(canvas.height!==Math.round(height*ratio))canvas.height=Math.round(height*ratio);
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  context.clearRect(0, 0, width, height);
  const frame = scene.frames[state.editorFrameIndex];
  const cellWidth = width / 21;
  const cellHeight = height / 6;
  context.fillStyle = '#0a0e10';
  context.fillRect(0, 0, width, height);
  frame.forEach((pixel, index) => {
    const x = index % 21;
    const y = Math.floor(index / 21);
    const ghost=$('#onion').checked && state.editorFrameIndex>0 && pixel.every(v=>v===0);
    const display=ghost?scene.frames[state.editorFrameIndex-1][index].map(v=>Math.round(v*.25)):pixel;
    context.fillStyle = 'rgb('+display.join(',')+')';
    context.fillRect(x * cellWidth + 1, y * cellHeight + 1, cellWidth - 2, cellHeight - 2);
    context.strokeStyle = '#ffffff1c';
    context.strokeRect(x * cellWidth, y * cellHeight, cellWidth, cellHeight);
  });
  if(full) LightStudio.timeline();
}

function mutateCurrentFrame(mutator) {
  LightStudio.stop();
  const scene = ensureEditableScene();
  if (!scene?.frames?.[state.editorFrameIndex]) return;
  pushHistory(scene);
  scene.frames[state.editorFrameIndex] = mutator(scene.frames[state.editorFrameIndex]);
  persistUserContent();
  state.transformedSignature = '';
  renderFrameEditor();
  renderStagePreview();
  renderLibrary();
}

function renderStagePreview() {
  const canvas = $('#ledPreviewCanvas');
  if (!canvas || !state.activeScene?.frames?.length) return;
  const frames = getTransformedFrames();
  if (!frames.length) return;
  const frameIndex = state.previewFrame % frames.length;
  const frame = frames.at(frameIndex);
  const elapsed = Math.floor(frameIndex / state.frameRate);
  setText('#previewTime', [Math.floor(elapsed / 60), elapsed % 60].map(value => String(value).padStart(2, '0')).join(':'));
  $('#timeline').value = Math.round(frameIndex / Math.max(1, frames.length - 1) * 100);
  const [rows, columns] = previewGeometry();
  setText('#stageFrame', `Frame ${frameIndex + 1} / ${frames.length}`);
  const container = canvas.parentElement;
  const containerWidth = Math.max(1, container?.clientWidth || 1);
  const containerHeight = Math.max(1, container?.clientHeight || 1);
  const availableWidth = Math.max(1, containerWidth - 48);
  const availableHeight = Math.max(1, containerHeight - 64);
  const aspect = rows === 1 ? 12 : columns / rows;
  let width = availableWidth;
  let height = width / aspect;
  if (height > availableHeight) {
    height = availableHeight;
    width = height * aspect;
  }
  canvas.style.width = `${width}px`;
  canvas.style.height = `${height}px`;
  canvas.style.left = `${(containerWidth - width) / 2}px`;
  canvas.style.top = `${22 + (availableHeight - height) / 2}px`;
  const ratio = window.devicePixelRatio || 1;
  const pixelWidth = Math.round(width * ratio);
  const pixelHeight = Math.round(height * ratio);
  if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
  if (canvas.height !== pixelHeight) canvas.height = pixelHeight;
  const context = canvas.getContext('2d');
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  context.clearRect(0, 0, width, height);
  const fallbackPixel = hexRgb(currentColors()[0]);
  const opts=optionsFor(selectedDevice()||{},activeDevices());
  const [part,count]=opts.segment;
  const level=(opts.reactive || opts.animation==='audio') && lastOutput!=null ? .08+.92*Math.min(1,lastOutput*2) : 1;
  const brightness=Number($('#brightness').value)/100;
  const gap = Math.min(2, width / columns / 4, height / rows / 4);
  const cellWidth = (width - gap * (columns - 1)) / columns;
  const cellHeight = (height - gap * (rows - 1)) / rows;
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      const position=column/Math.max(1,columns-1);
      const sourceX=Math.round((part+(opts.reverse?1-position:position))*20/count);
      let sourceY=Math.round(row/Math.max(1,rows-1)*5);
      if (rows===1) {
        sourceY=opts.row;
        if(sourceY===-1){
          let peak=-1;
          for(let y=0;y<6;y++){
            const light=Math.max(...(frame[y*21+sourceX]||fallbackPixel));
            if(light>=peak){peak=light;sourceY=y;}
          }
        }
      }
      const rawPixel=opts.zone ? LiveSync.sample(frame,21,6,opts.zone,opts.reverse?1-position:position,row/Math.max(1,rows-1),rows===1?opts.row:null) : frame[sourceY*21+sourceX]||fallbackPixel;
      const boost=level*(state.audioReactive ? .55+state.audioLevel*1.45:1);
      const pixel=rawPixel.map((v,i)=>Math.floor(brightness*Math.min(255,Math.round((Math.min(255,v*boost)/255)**opts.gamma*255*opts.gains[i]/100))));
      const isOff = Math.max(pixel[0], pixel[1], pixel[2]) === 0;
      const x = column * (cellWidth + gap);
      const y = row * (cellHeight + gap);
      context.fillStyle = isOff ? '#0d1518' : `rgb(${pixel[0]}, ${pixel[1]}, ${pixel[2]})`;
      context.fillRect(x, y, cellWidth, cellHeight);
      context.strokeStyle = isOff ? '#ffffff12' : '#ffffff22';
      context.strokeRect(x, y, cellWidth, cellHeight);
    }
  }
}

function setPreviewPlaying(playing) {
  state.playing = playing;
  const button = $('#playButton');
  const label = playing ? 'Pause preview' : 'Play preview';
  button.textContent = playing ? 'Ⅱ' : '▶';
  button.title = label;
  button.setAttribute('aria-label', label);
}

function advancePreviewFrame(frameCount, steps = 1) {
  if (!frameCount) return;
  const next = state.previewFrame + steps;
  if (state.loopMode === 'once' && next >= frameCount) {
    state.previewFrame = frameCount - 1;
    setPreviewPlaying(false);
  } else {
    state.previewFrame = next % frameCount;
  }
}

async function toggleAudioReactive(enabled) {
  state.audioReactive = enabled;
  if (!enabled) {
    state.audioLevel = 0;
    state.micStream?.getTracks().forEach(track=>track.stop());state.micStream=null;
    if (state.audioContext) await state.audioContext.close().catch(() => {});
    state.audioContext = null;
    state.audioAnalyser = null;
    state.audioSource = null;
    renderStagePreview();
    return;
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    if(!state.audioReactive){stream.getTracks().forEach(t=>t.stop());return;}
    state.micStream=stream;
    state.audioContext = new AudioContext();
    state.audioAnalyser = state.audioContext.createAnalyser();
    state.audioAnalyser.fftSize = 256;
    state.audioSource = state.audioContext.createMediaStreamSource(stream);
    state.audioSource.connect(state.audioAnalyser);
    const samples = new Uint8Array(state.audioAnalyser.fftSize);
    const tick = () => {
      if (!state.audioReactive || !state.audioAnalyser) return;
      state.audioAnalyser.getByteTimeDomainData(samples);
      state.audioLevel = Math.min(1, samples.reduce((sum, value) => sum + Math.abs(value - 128), 0) / samples.length / 64);
      renderStagePreview();
      requestAnimationFrame(tick);
    };
    tick();
  } catch (error) {
    state.audioReactive = false;
    if ($('#audioReactiveToggle')) $('#audioReactiveToggle').checked = false;
    setText('#connectionText', `Audio preview unavailable: ${error.message || error}`);
  }
}

function normalizePresetFrames(source) {
  // Single-frame presets can omit the outer animation array.
  const frames = typeof source?.[0]?.[0] === 'number' ? [source] : source;
  const validPixel = pixel => Array.isArray(pixel) && pixel.length === 3 &&
    pixel.every(value => Number.isInteger(value) && value >= 0 && value <= 255);
  if (!Array.isArray(frames) || !frames.length ||
      !frames.every(frame => Array.isArray(frame) && frame.length === 126 && frame.every(validPixel))) {
    throw new Error('Expected 126 RGB pixels per frame');
  }
  return frames;
}

async function loadOriginalPresets() {
  await Promise.all(state.scenes.filter(scene => scene.presetFile).map(async scene => {
    try {
      const response = await fetch(`presets/${scene.presetFile}.json`);
      if (!response.ok) return;
      const original = await response.json();
      scene.frames = normalizePresetFrames(original.frames);
      scene.frameDurations = scene.frames.map((_, index) => scene.frameDurations?.[index] || 100);
    } catch (error) {
      console.warn(`Preset ${scene.name} fallback`, error);
    }
  }));
  state.transformedSignature = '';
  if ($('[data-view-panel=profiles].active')) StudioProfiles.paint();
  if (state.activeScene) updateStageColors();
  renderFrameEditor();
  renderLibrary();
}

function transformSceneFrames(frames,d=state) {
  const colors = d.colors || currentColors();
  const primary = hexRgb(colors[0]);
  const secondary = hexRgb(colors[1]);
  if (d.source === 'solid' || (d.colorMode === 'original' && d.direction !== 'reverse')) return frames;
  return mapPixelsByFrame(frames,frame => {
    let result = frame.map((pixel, index) => {
      if (d.colorMode === 'original') return [...pixel];
      const intensity = Math.max(pixel[0], pixel[1], pixel[2]) / 255;
      if (d.colorMode === 'gradient') {
        const position = d.direction === 'vertical' ? Math.floor(index / 21) / 5 : (index % 21) / 20;
        return blendRgb(primary, secondary, position).map(Math.round);
      }
      return primary.map(channel => Math.round(channel * intensity));
    });
    if (d.direction === 'reverse') result.reverse();
    return result;
  });
}

function buildEffect(d=snapshot(),scene=currentSourceScene()) {
  const title=LightStudio.label(d.animationMode);
  if(title)return {
    id:'motion-'+d.animationMode,name:title,fps:d.frameRate,
    loop_mode:d.loopMode,frames:[{pixels:PixelTools.empty()}]
  };
  const raw=d.source==='solid'?[Array.from({length:126},()=>hexRgb(d.colors[0]))]:scene?.frames||[];
  const frames = transformSceneFrames(raw,d).map(pixels=>({pixels}));
  if (!frames.length) throw new Error('Choose a scene first');
  return {id:scene.id,name:scene.name,fps:d.frameRate,loop_mode:d.loopMode,frames};
}
function optionsFor(device, devices,d=snapshot(),scene=currentSourceScene()) {
  const span=devices.some(t=>t.id===device.id) && d.syncDevices && d.layout==='span' && devices.length>1;
  const pattern=LightStudio.label(d.animationMode)?{mode:d.animationMode,colors:d.colors.map(hexRgb),
    density:d.density??45,width:d.spread??55,direction:d.direction,rate:Math.max(60,Math.min(240,Math.round(d.frameRate)))}:null;
  return {...(deviceData[device.id]?.calibration || defaultCalibration()),
    pattern,durations:pattern?[]:scene?.frameDurations || [],speed:Number(d.speed)/100,
    zone:d.syncDevices && d.layout==='map'?LiveSync.zone(device):null,
    animation:d.animationMode,reactive:d.reactive,
    segment:span?[devices.findIndex(t=>t.id===device.id),devices.length]:[0,1]};
}

function sampleCanvas(source) {
  const canvas = document.createElement('canvas');
  canvas.width = 21; canvas.height = 6;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  context.drawImage(source, 0, 0, canvas.width, canvas.height);
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
  return Array.from({ length: 126 }, (_, index) => [pixels[index * 4], pixels[index * 4 + 1], pixels[index * 4 + 2]]);
}

function averageFrame(frame, offset = 0) {
  const samples = frame.filter((_, index) => index % 7 === offset % 7);
  const average = samples.reduce((sum, pixel) => sum.map((value, index) => value + pixel[index]), [0, 0, 0]).map(value => value / Math.max(1, samples.length));
  return rgbHex(average);
}

function waitForMediaEvent(source, eventName, signal, start) {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const timer = setTimeout(() => { cleanup(); reject(new Error(`Media ${eventName} timeout`)); }, 8000);
    const onEvent = () => { cleanup(); resolve(); };
    const onError = () => { cleanup(); reject(new Error('Media decode failed')); };
    const onAbort = () => { cleanup(); reject(signal.reason); };
    const cleanup = () => {
      clearTimeout(timer);
      source.removeEventListener(eventName, onEvent);
      source.removeEventListener('error', onError);
      signal.removeEventListener('abort', onAbort);
    };
    source.addEventListener(eventName, onEvent, { once: true });
    source.addEventListener('error', onError, { once: true });
    signal.addEventListener('abort', onAbort, { once: true });
    try { start(); } catch (error) { cleanup(); reject(error); }
  });
}

async function decodeGif(file, signal) {
  if (!globalThis.ImageDecoder || !await ImageDecoder.isTypeSupported('image/gif')) {
    throw new Error('Animated GIF decoding requires a newer WebView2 runtime');
  }
  signal.throwIfAborted();
  const decoder = new ImageDecoder({ type: 'image/gif', data: file.stream() });
  const closeDecoder = () => decoder.close();
  signal.addEventListener('abort', closeDecoder, { once: true });
  try {
    await decoder.tracks.ready;
    await decoder.completed;
    const count = decoder.tracks.selectedTrack?.frameCount || 0;
    if(count>18000) throw new Error('GIF exceeds 18,000 frames');
    const frames = [];
    const frameDurations = [];
    let poster;
    for (let index = 0; index < count; index += 1) {
      signal.throwIfAborted();
      const { image } = await decoder.decode({ frameIndex: index });
      try {
        if (index === Math.floor(count / 2)) poster = mediaPoster(image);
        frames.push(sampleCanvas(image));
        frameDurations.push(Math.max(1, (image.duration ?? 100000) / 1000));
      } finally {
        image.close();
      }
    }
    return { frames, frameDurations, poster };
  } finally {
    signal.removeEventListener('abort', closeDecoder);
    if (!signal.aborted) decoder.close();
  }
}

async function sampleVideo(file, signal) {
  const url = URL.createObjectURL(file);
  const source = document.createElement('video');
  source.preload = 'auto';
  source.muted = true;
  source.playsInline = true;
  try {
    await waitForMediaEvent(source, 'loadeddata', signal, () => { source.src = url; });
    const duration = source.duration;
    if (!Number.isFinite(duration) || duration <= 0) throw new Error('Video duration is unavailable');
    const frameCount = Math.max(1, Math.ceil(duration * 15));
    if (frameCount>18000) throw new Error('Choose a video up to 20 minutes');
    const frames = [sampleCanvas(source)];
    let poster = mediaPoster(source);
    for (let index = 1; index < frameCount; index += 1) {
      await waitForMediaEvent(source, 'seeked', signal, () => {
        source.currentTime = duration * index / frameCount;
      });
      if (index % 15 === 0) setText('#connectionText', 'MP4 · '+Math.floor(index*100/frameCount)+'%');
      if (index === Math.floor(frameCount / 2)) poster = mediaPoster(source);
      frames.push(sampleCanvas(source));
    }
    return { frames, poster, frameDurations: frames.map(() => duration * 1000 / frameCount) };
  } finally {
    source.removeAttribute('src');
    source.load();
    URL.revokeObjectURL(url);
  }
}

async function importMedia(files) {
  if(StudioProfiles.merging()||StudioMedia.editing()||state.mediaImport)return;
  const queue=Array.isArray(files)?files:[files];
  if(!queue[0])return;
  const batch=new AbortController(), failures=[];
  const libraryOnly=$('#mediaRoom').classList.contains('active');
  state.mediaImport=batch;
  $('#clipCancel').hidden=$('#cancelMedia').hidden=false;
  $('#clipImport').disabled=$('#importMedia').disabled=true;
  try{
    for(const [index,file] of queue.entries()){
      if(batch.signal.aborted)break;
      const isGif=file.type==='image/gif'||/\.gif$/i.test(file.name);
      const isMp4=file.type==='video/mp4'||/\.mp4$/i.test(file.name);
      const kind=isMp4?'MP4':'GIF';
      const signal=AbortSignal.any([batch.signal,AbortSignal.timeout(600000)]);
      const report=value=>StudioMedia.status((index+1)+' / '+queue.length+' · '+file.name+' · '+value);
      try{
        if(!file.size)throw Error('Empty file');
        if(!isGif&&!isMp4)throw Error('Choose a GIF or MP4 file');
        report(kind);
        const clip=await (window.__TAURI__?.app ? StudioMedia.decode(file,kind,signal,report)
          : isMp4?sampleVideo(file,signal):decodeGif(file,signal));
        signal.throwIfAborted();
        const {frames}=clip;
        if(!frames.length)throw Error('No frames decoded');
        const scene={...clip,id:'media-'+crypto.randomUUID(),name:file.name,kind,createdAt:Date.now(),
          colors:[averageFrame(frames[0]),averageFrame(frames.at(-1),2)]};
        const media=[scene,...state.media];
        await mediaStore(media,signal);
        state.media=media;
        if(!libraryOnly)StudioMedia.open(scene);
        StudioMedia.reveal(scene);
        renderScheduleScenes();
      }catch(error){
        if(!batch.signal.aborted)failures.push(file.name+' · '+(error.name==='QuotaExceededError'?'Scene storage is full':error.message||String(error)));
      }
    }
    StudioMedia.status(batch.signal.aborted?'Media import cancelled':failures.length?failures.join(' / '):'Import complete');
  }finally{
    state.mediaImport=null;
    $('#clipCancel').hidden=$('#cancelMedia').hidden=true;
    $('#clipImport').disabled=$('#importMedia').disabled=false;
  }
}

let scanningDevices,scanFailed=false;
function refreshDevices(){
  if(!scanningDevices)scanningDevices=scanDevices().finally(()=>{scanningDevices=null;});
  return scanningDevices;
}
async function scanDevices() {
  let devices;
  try{
    const rows=await invoke('list_devices');
    if(!Array.isArray(rows))throw Error('Missing device list');
    devices=rows.filter(isFifineDevice);
    if(scanFailed)setText('#connectionText','Device list restored');
    scanFailed=false;
  }catch{
    scanFailed=true;
    setText('#connectionText','Device scan failed. Retrying…');
    return;
  }
  if (state.devicesLoaded && JSON.stringify(devices) === JSON.stringify(state.devices)) return;
  const previous=state.selected;
  const hadMixer=hardwareMixerReady();
  remember();
  state.devicesLoaded = true;
  state.devices = devices;
  LiveSync.refresh();
  state.selectedDevices = state.selectedDevices.filter(id => state.devices.some(device => device.id === id));
  localStorage.setItem('fifine-selected-devices', JSON.stringify(state.selectedDevices));
  if (state.selectedDevices.length === 1 || !state.devices.some(device => device.id === state.selected)) {
    state.selected = state.selectedDevices[0] || state.devices[0]?.id || 'am8t';
  }
  if (ready && (previous!==state.selected || hadMixer!==hardwareMixerReady())) restoreDevice();
  renderDevices();
  renderDevicesPanel();
  renderScheduleScenes();
  if ($('#scheduleEnabled')) $('#scheduleEnabled').checked = localStorage.getItem('fifine-schedule-enabled') === '1';
  if ($('#scheduleTime')) $('#scheduleTime').value = localStorage.getItem('fifine-schedule-time') || '20:00';
  if ($('#scheduleScene') && localStorage.getItem('fifine-schedule-scene')) $('#scheduleScene').value = localStorage.getItem('fifine-schedule-scene');
  setText('#stageDevice', selectedDevice()?.name || 'Preview device');
  Automation.devicesChanged();
}

async function sendConfig(command, value = 1) {
  const device = selectedDevice();
  if (!device || device.status !== 'connected' || device.profile_id !== 'am8-pro') { setText('#connectionText', 'RGB scene editing is available. Device switches require AM8 Pro.'); return; }
  try {
    await invoke('send_config', { request: { device_id: device.id, command, value } });
    setText('#connectionText',Object.values(mixerCommands).includes(command)?'Level sent to AM8 Pro':'Device command sent');
    return true;
  } catch (error) { setText('#connectionText',String(error));return false; }
}

async function sendEq() {
  const device = selectedDevice();
  if (!device || device.status !== 'connected' || device.profile_id !== 'am8-pro') { setText('#connectionText', 'EQ hardware controls currently require AM8 Pro.'); return; }
  try { await invoke('send_eq', { request: { device_id: device.id, channel: state.eqChannel, points: state.eqPoints } }); setText('#connectionText', 'EQ sent'); } catch (error) { setText('#connectionText', String(error)); }
  setTimeout(() => setText('#connectionText', 'Ready'), 1800);
}

function applyScene() {
  return sendLighting(activeDevices(),snapshot(),currentSourceScene(),true);
}
// Automation takes a snapshot of the saved settings and targets, leaving the editor untouched.
async function sendLighting(devices,d,source,manual=false) {
  if (state.sendingScene) return;
  if (!devices.length) {
    setText('#connectionText', 'No target devices');
    return;
  }
  const brightness = Number(d.brightness);
  state.sendingScene = true;
  $('#applyButton').disabled = true;
  $('#syncNow').disabled = true;
  $('#stopDeviceEffects').disabled = true;
  try {
    if(manual)remember();
    const records=window.__TAURI__?.app && d.source==='media' && !LightStudio.label(d.animationMode) &&
      ['GIF','MP4'].includes(source?.kind) && StudioMedia.compact(source).records;
    const style=records && {colors:d.colors.slice(0,2).map(hexRgb),treatment:d.colorMode,direction:d.direction};
    const effect=records ? {id:source.id,name:source.name,fps:d.frameRate,loop_mode:d.loopMode,frames:[]} : buildEffect(d,source);
    const options=devices.map(device=>optionsFor(device,devices,d,source));
    const synchronized = d.syncDevices && devices.length > 1;
    const startAt = synchronized ? Date.now() + 500 : null;
    const failures = [];
    for (const device of devices) {
      try {
        const request={
          device_id: device.id,
          brightness,
          render:options[devices.indexOf(device)],
          effect,
          start_at_ms: startAt,
          keep_existing: false,
        };
        if(records){
          request.render.durations=[];
          await invoke('play_media',StudioMedia.packet({request,...style},records));
        }else await invoke('set_effect',{request});
      } catch (error) {
        failures.push(`${device.name}: ${String(error)}`);
      }
    }
    if (failures.length) setText('#connectionText', failures.join(' · '));
    else if (devices.some(device => device.status === 'connected')) setText('#connectionText', synchronized ? `Synchronized scene sent to ${devices.length} devices` : `Scene sent to ${devices.length} device${devices.length === 1 ? '' : 's'}`);
    else setText('#connectionText', 'Preview scene stored');
    return !failures.length;
  } catch (error) {
    setText('#connectionText', String(error));
  } finally {
    state.sendingScene = false;
    $('#applyButton').disabled = false;
    $('#syncNow').disabled = false;
    $('#stopDeviceEffects').disabled = false;
  }
}

async function checkPlaybackStatus() {
  try {
    const current=await invoke('playback_metrics') || [];
    if(JSON.stringify(metrics)!==JSON.stringify(current)){
      const failed=current.find(m=>m.error && !metrics.some(old=>old.id===m.id && old.error===m.error));
      if (failed) setText('#connectionText',failed.error);
      metrics=current;
      showMetrics();
    }
  } catch (error) {
    console.warn('Playback status unavailable', error);
  }
}

async function controlWindow(action) {
  if(action==='close'||action==='minimize')VoiceStudio.stop();
  try {
    const current = window.__TAURI__?.window?.getCurrentWindow?.();
    if (current && typeof current[action] === 'function') await current[action]();
  } catch (error) { setText('#connectionText', String(error)); }
}

const sceneSettings = ['density','spread','colorMode','direction','animationMode','previewLayout','loopMode','frameRate','syncDevices'];
const defaultCalibration = () => ({order:'RGB', gains:[100,100,100], gamma:1, reverse:false, delay:0, row:-1});
const deviceData = readStoredJson('studio-device-settings', {});
const profiles = readStoredJson('studio-profiles', []);
const originalPalettes = new Map(state.scenes.map(s => [s.id,[...s.colors]]));
const switches = new Map();
const pendingSwitches = new Set();
let ready = false;
let metrics = [];
let lastOutput = null;
let reading = false;
let pendingVolumeUntil = 0;
const configFor = id => {
  if(!deviceData[id] || typeof deviceData[id]!=='object' || Array.isArray(deviceData[id])) deviceData[id]={};
  return deviceData[id];
};
function snapshot() {
  const values = Object.fromEntries(sceneSettings.map(key=>[key,state[key]]));
  return {...values,scene:state.activeScene?.id,colors:[...currentColors()],source:state.source,
    brightness:$('#brightness').value,speed:$('#speed').value,reactive:$('#systemReactive').checked,layout:$('#syncLayout').value};
}
function writeSettings() {
  try { localStorage.setItem('studio-device-settings', JSON.stringify(deviceData)); }
  catch { setText('#connectionText','Storage full. Settings not saved.'); }
}
function remember() {
  if (!ready || !selectedDevice() || !state.activeScene) return;
  configFor(state.selected).draft = snapshot();
  writeSettings();
}
function loadDraft(draft) {
  const scene = [...state.scenes,...state.media].find(s=>s.id===draft.scene) || state.scenes[0];
  state.density=45;state.spread=55;
  for (const key of sceneSettings) if (draft[key] != null) state[key]=draft[key];
  scene.colors=[...(draft.scene===scene.id && Array.isArray(draft.colors) && draft.colors.length>=2 && draft.colors || originalPalettes.get(scene.id) || scene.colors)];
  $('#brightness').value=draft.brightness;
  $('#speed').value=draft.speed;
  $('#systemReactive').checked=!!draft.reactive;
  $('#syncLayout').value=draft.layout || 'mirror';
  setText('#brightnessValue',draft.brightness+'%');
  setText('#speedValue',parseFloat((draft.speed/100).toFixed(2))+'×');
  const previous = ready;
  ready=false;
  selectScene(scene);
  if (draft.scene===scene.id) setSourceTab(draft.source);
  updateStageColors();
  updateCapability();
  ready=previous;
}
function restoreDevice() {
  const data = configFor(state.selected);
  const c=Array.isArray(data.calibration?.gains)&&data.calibration.gains.length===3?data.calibration:defaultCalibration();
  setText('#calDevice',selectedDevice()?.name || 'Preview');
  $('#order').value=c.order;
  $('#orientation').value=c.reverse?'reverse':'normal';
  $('#gamma').value=c.gamma;
  $('#stripRow').value=c.row;
  $('#stripRow').disabled=deviceGeometry()[0]!==1;
  $('#syncDelay').value=c.delay;
  ['gainR','gainG','gainB'].forEach((id,i)=>$('#'+id).value=c.gains[i]);
  if (ready) loadDraft(data.draft || state.initialDraft);
  StudioProfiles.restoreAudio();
  $('#readHardware').disabled=!hardwareMixerReady();
  $('#readHardware').checked=!!data.readHardware && !$('#readHardware').disabled;
  setText('#micStatus','—');
  StudioProfiles.updateRead();
  document.querySelectorAll('.toggle-grid button').forEach(button=>button.classList.toggle('active',!!switches.get(state.selected+button.dataset.command)));
  displaySwitches();
}
function chooseDevice(id) {
  remember();
  state.selected=id;
  state.selectedDevices=[id];
  LiveSync.focusDevice(id);
  localStorage.setItem('fifine-selected-devices',JSON.stringify(state.selectedDevices));
  setText('#stageDevice',selectedDevice()?.name || 'Preview device');
  restoreDevice();
  renderDevices();
  renderDevicesPanel();
  renderStagePreview();
  showMetrics();
}
function readCalibration() {
  const number=id=>{
    const el=$('#'+id);
    const value=Math.max(Number(el.min),Math.min(Number(el.max),Number(el.value)));
    el.value=value;
    return value;
  };
  configFor(state.selected).calibration={
    order:$('#order').value,reverse:$('#orientation').value==='reverse', gamma:number('gamma'),
    gains:['gainR','gainG','gainB'].map(id=>Math.round(number(id))), delay:Math.round(number('syncDelay')),row:Number($('#stripRow').value)
  };
  writeSettings();
  renderStagePreview();
}
function renderProfiles() {
  $('#profileList').replaceChildren(...profiles.map((p,i)=>new Option(p.name,i)));
  $('#deleteProfile').disabled=$('#loadProfile').disabled=!profiles.length;
}
function refreshProfileList() {
  localStorage.setItem('studio-profiles',JSON.stringify(profiles));
  renderProfiles();
}
function showMetrics() {
  const info=metrics.find(m=>m.id===state.selected);
  setText('#usbRate',info?.status==='playing' ? 'USB '+info.fps+' FPS' : '');
  const list=$('#playbackList');
  list.replaceChildren();
  const ids=new Set([...state.devices.filter(d=>d.status==='connected').map(d=>d.id),...metrics.map(m=>m.id)]);
  if (!ids.size) list.textContent='No connected hardware';
  for (const id of ids) {
    const m=metrics.find(row=>row.id===id);
    const card=document.createElement('article');
    const title=document.createElement('strong');
    title.textContent=state.devices.find(d=>d.id===id)?.name || id;
    const details=document.createElement('small');
    details.textContent=m ? [m.scene, m.status, m.fps+' / '+m.target+' FPS', m.frames+' frames', m.dropped+' dropped',m.reconnects+' reconnects', m.error].filter(Boolean).join(' · ') : 'Idle';
    card.append(title,details);
    if (m) {
      const stop=document.createElement('button');stop.className='button subtle';stop.textContent='Stop';
      stop.onclick=async()=>{await invoke('stop_effect',{deviceIds:[id]});await checkPlaybackStatus();};
      card.append(stop);
    }
    list.append(card);
  }
  if (info?.status==='playing') setText('#homeSignalStatus','USB · '+info.fps+' FPS');
  else if ($('#homeSignalStatus').textContent.startsWith('USB ·')) setText('#homeSignalStatus','Idle');
}
function displaySwitches() {
  const muted=switches.get(state.selected+'micSwitch');
  const headphones=switches.get(state.selected+'headphoneSwitch');
  for(const [command,enabled] of [['micSwitch',muted],['headphoneSwitch',headphones]]){
    const button=$('[data-mixer-command="'+command+'"]');
    button.setAttribute('aria-pressed',String(!!enabled));
  }
  setText('[data-mixer-command="micSwitch"]',muted?'Unmute microphone':'Mute microphone');
  setText('[data-mixer-command="headphoneSwitch"]',headphones?'Unmute headphones':'Mute headphones');
  document.querySelectorAll('.toggle-grid button').forEach(button=>button.classList.toggle('active',!!switches.get(state.selected+button.dataset.command)));
}
async function toggleSwitch(command){
  const key=state.selected+command;
  if(pendingSwitches.has(key))return;
  pendingSwitches.add(key);
  const active=!switches.get(key);
  pendingVolumeUntil=Date.now()+1000;
  try {
    if (await sendConfig(command,Number(active))) {
      switches.set(key,active);
      displaySwitches();
    }
  } finally {pendingSwitches.delete(key);}
}
async function pollMic(){
  if (reading || !$('#readHardware').checked || $('#readHardware').disabled || Date.now()<pendingVolumeUntil) return;
  const deviceId=state.selected;
  reading=true;
  try {
    const status=await invoke('read_mic',{deviceId});
    if (state.selected!==deviceId || Date.now()<pendingVolumeUntil || !$('#readHardware').checked || !status) return;
    switches.set(deviceId+'micSwitch',status.muted);
    displaySwitches();
    if (StudioProfiles.held(deviceId)) return;
    setText('#micStatus',status.muted?'Microphone muted':'Microphone on');
    document.querySelectorAll('.mixer-slider input').forEach((input,i)=>{
      if (!input.matches(':active') && !input.dialDragging){
        input.value=Math.round(status.levels[i]*100/(i===2?24:27));
        updateDial(input);
      }
    });
  } catch {
    if (state.selected===deviceId && !StudioProfiles.held(deviceId)) setText('#micStatus','No hardware response');
  } finally { reading=false; }
}
async function pollLevels(){
  if (document.hidden || !$('[data-view-panel=studio].active')) return;
  try {lastOutput=(await invoke('audio_levels'))?.output??null;}
  catch {lastOutput=null;}
}
function setupWorkspace() {
  state.initialDraft=snapshot();
  ready=true;
  restoreDevice();
  renderProfiles();
  $('#calibration').onchange=readCalibration;
  $('#resetCalibration').onclick=()=>{
    remember();configFor(state.selected).calibration=defaultCalibration();writeSettings();restoreDevice();
  };
  document.querySelectorAll('[data-test-color]').forEach(button=>{
    button.style.background=button.dataset.testColor;
    button.onclick=()=>{
      setSourceTab('solid');state.animationMode='static';state.colorMode='original';
      $('#systemReactive').checked=false;
      state.activeScene.colors[0]=button.dataset.testColor;
      state.transformedSignature='';updateStageColors();remember();selectView('studio');
    };
  });
  $('#saveProfile').onclick=()=>{
    const name=$('#profileName').value.trim();
    if (!name) return $('#profileName').focus();
    profiles.unshift({name,draft:snapshot()});
    refreshProfileList();$('#profileName').value='';
  };
  $('#loadProfile').onclick=()=>{
    const profile=profiles[Number($('#profileList').value)];
    if (![...state.scenes,...state.media].some(s=>s.id===profile.draft.scene)) return setText('#connectionText','Missing scene');
    loadDraft(profile.draft);remember();selectView('studio');
  };
  $('#deleteProfile').onclick=()=>{
    profiles.splice(Number($('#profileList').value),1);refreshProfileList();
  };
  $('#stopAll').onclick=async()=>{await invoke('stop_effect',{deviceIds:null});checkPlaybackStatus();};
  $('#readHardware').onchange=()=>{
    StudioProfiles.release(state.selected);
    configFor(state.selected).readHardware=$('#readHardware').checked;
    writeSettings();setText('#micStatus','—');pollMic();
  };
  $('#startup').onchange=async event=>{
    const input=event.target;
    try{input.checked=await invoke('startup',{enabled:input.checked});}
    catch(error){input.checked=!input.checked;setText('#connectionText',String(error));}
  };
  invoke('startup',{enabled:null}).then(enabled=>{
    if(typeof enabled==='boolean'){$('#startup').disabled=false;$('#startup').checked=enabled;}
  }).catch(console.warn);
  window.__TAURI__?.event?.listen('studio-view',event=>event.payload==='mini'?Soundboard.mini(true):event.payload==='automation'?Automation.open():selectView(event.payload));
  document.addEventListener('change',event=>{
    if(event.target.closest('.inspector-card,.stage-card') && event.target.id!=='timeline') remember();
  });
  window.addEventListener('pagehide',remember);
  setInterval(pollLevels,100);
  setInterval(pollMic,1200);
  showMetrics();
}

// Media uses a separate database so long animations do not consume the settings quota.
function mediaStore(value, signal, custom, key='media') {
  return new Promise((resolve,reject)=>{
    const request=indexedDB.open('fifine-studio-media',1);
    request.onupgradeneeded=()=>request.result.createObjectStore('library');
    request.onerror=()=>reject(request.error);
    request.onsuccess=()=>{
      const db=request.result;
      if (signal?.aborted) {db.close();reject(signal.reason);return;}
      const tx=db.transaction('library',value || custom?'readwrite':'readonly');
      const store=tx.objectStore('library');
      const cancel=()=>{try{tx.abort();}catch{}};
      const close=()=>{signal?.removeEventListener('abort',cancel);db.close();};
      signal?.addEventListener('abort',cancel,{once:true});
      try{
        if(custom)store.put(custom,'custom');
        // Keep 0.4 media readable if the user reopens the previous executable.
        const action=value?store.put(value.map(StudioMedia.compact),'media-v5'):custom?null:store.get(key==='media'?'media-v5':key);
        let legacy;
        if(!value&&!custom&&key==='media')action.onsuccess=()=>{
          if(action.result===undefined)legacy=store.get('media');
        };
        tx.oncomplete=()=>{close();resolve(legacy?.result??action?.result);};
        tx.onabort=()=>{close();reject(signal?.reason || tx.error || new Error('Storage interrupted'));};
      }catch(error){close();reject(error);}
    };
  });
}

async function boot() {
  WindowsMixer.init();
  StudioMedia.init();
  try {
    const custom=await mediaStore(undefined,undefined,undefined,'custom');
    if(Array.isArray(custom))state.scenes=[...state.scenes.filter(s=>s.kind==='Preset'),...custom];
    const stored=await mediaStore();
    if (Array.isArray(stored)) state.media=stored.map(StudioMedia.inflate);
    else if (state.media.length) await mediaStore(state.media);
  } catch(error){console.warn('Media database unavailable',error);}
  await refreshDevices();
  selectScene(state.scenes[0]);
  setupWorkspace();
  renderLibrary();
  state.eqPoints = sanitizeEqBands(state.eqPoints);
  state.eqByChannel = {
    Music: state.eqPoints,
    Mic: sanitizeEqBands(readStoredJson('fifine-eq-Mic', [{ filter_type: 1, frequency: 120, q: 1, gain: 0 }, { filter_type: 1, frequency: 3000, q: 1.1, gain: 0 }])),
  };
  VoiceStudio.init();
  LiveSync.init();
  EqEditor.init();
  renderEqRows();
  LightStudio.init();
  StudioProfiles.init();
  const soundReady=Soundboard.init();
  const presetReady=loadOriginalPresets();
  new ResizeObserver(() => {
    if ($('#visualStage').clientWidth) renderStagePreview();
  }).observe($('#visualStage'));
  $('#brightness').oninput = event => {setText('#brightnessValue', event.target.value+'%');renderStagePreview();};
  $('#speed').oninput = event => { setText('#speedValue', `${(event.target.value / 100).toFixed(1)}×`); state.transformedSignature = ''; renderStagePreview(); };
  $('#frameRate').oninput = event => { state.frameRate = Math.max(10, Math.min(240, Number(event.target.value) || 60)); persistLightSettings(); setText('#frameRateValue', `${state.frameRate} FPS`); setText('#fpsLabel', `${state.frameRate} FPS`); state.transformedSignature = ''; renderStagePreview(); };
  $('#timeline').oninput = event => { const count = getTransformedFrames().length; if (count) { state.previewFrame = Math.round(Number(event.target.value) / 100 * (count - 1)); renderStagePreview(); } };
  applyTheme(state.theme);
  const startStudio = localStorage.getItem('fifine-start-studio');
  const animateStage = localStorage.getItem('fifine-animate-stage');
  const compactRail = localStorage.getItem('fifine-compact-rail');
  $('#startStudio').checked = startStudio === '1';
  selectView(startStudio === '1' ? 'studio' : 'home');
  if ($('#animateStage')) { $('#animateStage').checked = animateStage !== '0'; document.body.classList.toggle('stage-paused', animateStage === '0'); }
  if ($('#compactRail')) { $('#compactRail').checked = compactRail === '1'; document.body.classList.toggle('compact-rail', compactRail === '1'); }
  renderDevicesPanel();
  setPreviewPlaying(state.playing);
  let lastPreviewAt;
  function tickPreview(now) {
    requestAnimationFrame(tickPreview);
    if (!state.playing || !state.activeScene?.frames?.length || document.hidden ||
        !$('#animateStage').checked || !$('#visualStage').clientWidth) {
      lastPreviewAt = undefined;
      return;
    }
    lastPreviewAt ??= now;
    const frameInterval = 1000 / Math.max(10, Math.min(240, state.frameRate));
    const steps = Math.floor((now - lastPreviewAt) / frameInterval);
    if (!steps) return;
    lastPreviewAt += steps * frameInterval;
    const frameCount = getTransformedFrames().length;
    advancePreviewFrame(frameCount, steps);
    renderStagePreview();
  }
  requestAnimationFrame(tickPreview);
  setInterval(checkPlaybackStatus, 600);
  setInterval(refreshDevices, 5000);
  await Promise.all([presetReady,soundReady]);
  await Automation.init();
  StudioUpdates.init();
}

$('#mediaInput').onchange = event => {
  const file = [...event.target.files];
  event.target.value = '';
  return importMedia(file);
};
$('#importMedia').onclick = () => $('#mediaInput').click();
$('#cancelMedia').onclick = () => state.mediaImport?.abort();
document.querySelectorAll('[data-inspect]').forEach(button => {
  button.onclick = () => {
    document.querySelectorAll('[data-inspect]').forEach(item => item.setAttribute('aria-pressed', String(item === button)));
    document.querySelectorAll('[data-controls]').forEach(group => { group.hidden = group.dataset.controls !== button.dataset.inspect; });
    LightStudio.refreshTiles();
  };
});
$('#backToStage').onclick = () => {
  $('.main-panel').scrollTop = 0;
  $('#openFrames').focus({preventScroll:true});
};
$('#flipHorizontal').onclick = () => mutateCurrentFrame(frame => Array.from({ length: 6 }, (_, row) => frame.slice(row * 21, row * 21 + 21).reverse()).flat());
$('#flipVertical').onclick = () => mutateCurrentFrame(frame => Array.from({ length: 6 }, (_, row) => frame.slice((5 - row) * 21, (6 - row) * 21)).flat());
$('#clearFrame').onclick = () => mutateCurrentFrame(frame => frame.map(() => [0, 0, 0]));
$('#undoFrame').onclick = () => { LightStudio.stop(); const scene=state.activeScene; if(scene) restoreHistory(scene, 'undo'); };
$('#redoFrame').onclick = () => { LightStudio.stop(); const scene=state.activeScene; if(scene) restoreHistory(scene, 'redo'); };
$('#addDevice').onclick = refreshDevices;
$('#librarySearch').oninput = () => {
  $('#sceneQuery').value = $('#librarySearch').value;
  renderLibrary();
};
$('#sceneFinder').onsubmit = event => {
  event.preventDefault();
  selectView('studio');
  $('#librarySearch').value = $('#sceneQuery').value.trim();
  $('.filter[data-filter="all"]').click();
  $('.library-section').scrollIntoView({ block: 'start' });
  $('#librarySearch').focus({ preventScroll: true });
};
$('#sceneQuery').onsearch = () => {
  if (!$('#sceneQuery').value) {
    $('#librarySearch').value = '';
    renderLibrary();
  }
};
$('#applyButton').onclick = applyScene;
$('#stopDeviceEffects').onclick = async () => {
  const deviceIds = activeDevices().map(device => device.id);
  if (!deviceIds.length || state.sendingScene) return;
  try {
    await invoke('stop_effect', { deviceIds });
    setText('#connectionText', 'Playback stopped on selected devices');
  } catch (error) {
    setText('#connectionText', String(error));
  }
};
$('#playButton').onclick = () => {
  if (!state.playing && state.loopMode === 'once' &&
      state.previewFrame >= getTransformedFrames().length - 1) {
    state.previewFrame = 0;
  }
  setPreviewPlaying(!state.playing);
  renderStagePreview();
};
$('#audioReactiveToggle').onchange = event => toggleAudioReactive(event.target.checked);
$('#fullscreenButton').onclick = async () => { if (document.fullscreenElement) await document.exitFullscreen(); else await $('#visualStage').requestFullscreen?.(); };
$('#resetDevice').onclick = () => sendConfig('reset', 0);
$('#sendEq').onclick = sendEq;
document.querySelectorAll('.toggle-grid button').forEach(button=>button.onclick=()=>toggleSwitch(button.dataset.command));
document.querySelectorAll('.source-tabs button[data-source]').forEach(button => { button.onclick = () => { if(button.dataset.source==='media'){if(state.media.length)StudioMedia.open(state.media.includes(state.activeScene)?state.activeScene:state.media[0]);else selectView('media');return;} if(LightStudio.generated())state.animationMode='ambient';setSourceTab(button.dataset.source); if (state.source === 'solid') $('#secondaryColor').value = $('#primaryColor').value; state.transformedSignature = ''; updateStageColors(); }; });
document.querySelectorAll('.filter').forEach(button => { button.onclick = () => { state.libraryFilter = button.dataset.filter || 'all'; document.querySelectorAll('.filter').forEach(item => item.classList.toggle('selected', item === button)); renderLibrary(); }; });
document.querySelectorAll('.rail-icon').forEach(button => { button.onclick = () => selectView(button.dataset.view); });
document.querySelectorAll('[data-jump]').forEach(button => { button.onclick = () => selectView(button.dataset.jump); });
document.querySelectorAll('.theme-option').forEach(button => { button.onclick = () => applyTheme(button.dataset.theme); });
$('#devicesRefresh').onclick = refreshDevices;
$('#syncNow').onclick = async () => { state.syncDevices = true; if ($('#syncDevicesToggle')) $('#syncDevicesToggle').checked = true; await applyScene(); };
$('#selectAllDevices').onclick = () => { const devices = state.devices.filter(isFifineDevice); state.selectedDevices = state.selectedDevices.length === devices.length ? [] : devices.map(device => device.id); localStorage.setItem('fifine-selected-devices', JSON.stringify(state.selectedDevices)); renderDevicesPanel(); };
$('#resetAppearance').onclick = () => applyTheme('graphite');
$('#animateStage').onchange = event => { document.body.classList.toggle('stage-paused', !event.target.checked); localStorage.setItem('fifine-animate-stage', event.target.checked ? '1' : '0'); };
$('#compactRail').onchange = event => { document.body.classList.toggle('compact-rail', event.target.checked); localStorage.setItem('fifine-compact-rail', event.target.checked ? '1' : '0'); };
$('#startStudio').onchange = event => localStorage.setItem('fifine-start-studio', event.target.checked ? '1' : '0');
$('#scheduleEnabled').onchange = event => {
  if(event.target.checked){
    localStorage.setItem('fifine-schedule-scene',$('#scheduleScene').value);
    localStorage.setItem('fifine-schedule-time',$('#scheduleTime').value||'20:00');
  }
  localStorage.setItem('fifine-schedule-enabled',event.target.checked?'1':'0');
};
$('#scheduleTime').onchange = event => localStorage.setItem('fifine-schedule-time', event.target.value);
$('#scheduleScene').onchange = event => localStorage.setItem('fifine-schedule-scene', event.target.value);
$('#colorMode').onchange = event => { state.colorMode = event.target.value; persistLightSettings(); updateStageColors(); };
$('#directionSelect').onchange = event => { state.direction = event.target.value; persistLightSettings(); updateStageColors(); };
$('#previewLayout').onchange = event => { state.previewLayout = event.target.value; persistLightSettings(); updateCapability(); renderStagePreview(); };
$('#loopMode').onchange = event => { state.loopMode = event.target.value; persistLightSettings(); state.previewFrame = 0; state.transformedSignature = ''; renderStagePreview(); };
$('#syncLayout').onchange=()=>{remember();renderStagePreview();};
$('#syncDevicesToggle').onchange = event => { state.syncDevices = event.target.checked; persistLightSettings(); updateCapability(); };
document.querySelectorAll('#customColorSwatches button').forEach(button => { button.title = button.dataset.color; button.setAttribute('aria-label', 'Primary color ' + button.dataset.color); button.onclick = () => { $('#primaryColor').value = button.dataset.color; $('#primaryColor').dispatchEvent(new Event('input'));$('#primaryColor').onchange(); }; });
document.querySelectorAll('[data-eq-tab]').forEach(button => { button.onclick = () => { if (state.eqByChannel) state.eqByChannel[state.eqChannel] = state.eqPoints; state.eqChannel = button.dataset.eqTab; state.eqPoints = state.eqByChannel?.[state.eqChannel] || []; document.querySelectorAll('[data-eq-tab]').forEach(item => item.classList.toggle('selected', item === button)); renderEqRows(); setText('#connectionText', `${state.eqChannel} EQ`); }; });
const EQ_PRESETS = {
  flat: [{filter_type:1, frequency:1000, q:1.2, gain:0}],
  voice: [{filter_type:1, frequency:120, q:1, gain:-2}, {filter_type:1, frequency:2500, q:1.1, gain:3}, {filter_type:1, frequency:7000, q:1, gain:2}],
  music: [{filter_type:1, frequency:80, q:.9, gain:3}, {filter_type:1, frequency:1000, q:1.2, gain:0}, {filter_type:1, frequency:10000, q:.8, gain:2}],
  warm: [{filter_type:0,frequency:180,q:1,gain:2.5},{filter_type:1,frequency:460,q:1.2,gain:-2},{filter_type:2,frequency:6500,q:1,gain:-1.5}],
  radio: [{filter_type:0,frequency:80,q:1,gain:-5},{filter_type:1,frequency:200,q:1,gain:2},{filter_type:1,frequency:500,q:1.3,gain:-2},{filter_type:1,frequency:3200,q:1.2,gain:3},{filter_type:2,frequency:9500,q:1,gain:-1}],
  reset: [],
};
document.querySelectorAll('[data-eq-preset]').forEach(button => {
  const points = EQ_PRESETS[button.dataset.eqPreset];
  if (points.length) {
    // Magnify small differences in the thumbnail only.
    button.insertAdjacentHTML('beforeend', `<svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path d="${eqResponse(points, 80, 6)}"/></svg>`);
  }
  button.onclick = () => {
    state.eqPoints = points.map(point => ({ ...point }));
    saveEqBands();
    renderEqRows();
  };
});
document.querySelectorAll('[data-mixer-command]').forEach(button=>button.onclick=()=>toggleSwitch(button.dataset.mixerCommand));
const mixerCommands = { inputVolume: 'inputVolumn', monitorVolume: 'outputVolumn', outputVolume: 'mixVolumn' };
function updateDial(input) {
  setText(`#${input.id}Value`, `${input.value}%`);
  input.closest('.mixer-card').style.setProperty('--level', input.value);
}
document.querySelectorAll('.mixer-slider input').forEach(input => {
  updateDial(input);
  const dial = input.closest('.mixer-card').querySelector('.level-dial');
  dial.title = 'Drag up or down to change volume';
  let drag;
  dial.onpointerdown = event => {
    if (event.button !== 0 || !event.isPrimary) return;
    input.dialDragging=true;
    drag = { startY: event.clientY, level: Number(input.value), device: state.selected };
    dial.setPointerCapture(event.pointerId);
    input.focus({ preventScroll: true });
  };
  dial.onpointermove = event => {
    if (!dial.hasPointerCapture(event.pointerId) || !drag || state.selected !== drag.device) return;
    const value = Math.max(0, Math.min(100, Math.round(drag.level + (drag.startY - event.clientY) / 2)));
    if (value !== Number(input.value)) {
      input.value = value;
      input.dispatchEvent(new Event('input'));
    }
  };
  dial.onlostpointercapture = () => { drag = null; input.dialDragging=false; };
  input.oninput = () => {
    updateDial(input);
    StudioProfiles.release(state.selected);
    StudioProfiles.rememberAudio();
    if (hardwareMixerReady()) {
      pendingVolumeUntil=Date.now()+1000;
      clearTimeout(input.sendTimer);
      const target=state.selected,value=Number(input.value);
      input.sendTimer=setTimeout(async()=>{
        if(target!==state.selected)return;
        const ok=await sendConfig(mixerCommands[input.id],value);
        if(target===state.selected && Number(input.value)===value){
          setText('#mixerStatus',ok?'Level sent to AM8 Pro':'Could not send level. Check the USB connection.');
        }
      },45);
    }
  };
});
$('#primaryColor').oninput = event => { if (state.activeScene) state.activeScene.colors[0] = event.target.value; updateStageColors(); };
$('#secondaryColor').oninput = event => { if (state.activeScene) state.activeScene.colors[1] = event.target.value; updateStageColors(); };
for(const id of ['primaryColor','secondaryColor','patternA','patternB'])$('#'+id).onchange=()=>{remember();if(state.activeScene.kind==='Custom')persistUserContent();};
document.querySelectorAll('.window-actions button').forEach((button, index) => { button.onclick = () => controlWindow(['minimize', 'toggleMaximize', 'close'][index]); });
window.addEventListener('resize', renderStagePreview);
document.addEventListener('keydown', event => {
  if (!(event.ctrlKey || event.metaKey)) return;
  if (event.key.toLowerCase() === 'k') {
    event.preventDefault();
    $('#sceneQuery').focus();
    $('#sceneQuery').select();
    return;
  }
  if (event.target.matches('input, textarea, select')) return;
  const scene = state.activeScene;
  if (!scene || LightStudio.generated() || !document.querySelector('[data-view-panel="studio"].active')) return;
  if (['z','y'].includes(event.key.toLowerCase()))LightStudio.stop();
  if (event.key.toLowerCase() === 'z') { event.preventDefault(); restoreHistory(state.activeScene, event.shiftKey ? 'redo' : 'undo'); }
  if (event.key.toLowerCase() === 'y') { event.preventDefault(); restoreHistory(state.activeScene, 'redo'); }
  if (event.key.toLowerCase() === 's') { event.preventDefault(); persistUserContent(); }
});
const stage = $('#visualStage');
if (stage) {
  stage.addEventListener('dragover', event => { event.preventDefault(); stage.classList.add('dragging'); });
  stage.addEventListener('dragleave', () => stage.classList.remove('dragging'));
  stage.addEventListener('drop', event => { event.preventDefault(); stage.classList.remove('dragging'); importMedia([...(event.dataTransfer?.files || [])]); });
}
boot();
