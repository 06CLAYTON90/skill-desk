// Bundles web/check.main.js and what it needs into one plain script. No dependencies, no network.
const fs = require('fs'), path = require('path');
const mods = new Map();
const stubs = { process: 'module.exports = { env: {}, emitWarning: function (w) { console.warn(w); } };', buffer: 'module.exports = {};' };
function add(file) {
  if (mods.has(file)) return mods.get(file).id;
  const m = { id: mods.size, code: '' };
  mods.set(file, m);
  const src = stubs[file] ?? fs.readFileSync(file, 'utf8');
  m.code = src.replace(/\brequire\((['"])([^'"]+)\1\)/g, (_, _q, name) => {
    if (stubs[name]) return `require(${add(name)})`;
    return `require(${add(require.resolve(name, { paths: [path.dirname(file)] }))})`;
  }).replace(/^\/\/# sourceMappingURL=.*$/m, '');
  return m.id;
}
add(path.join(__dirname, 'check.main.js'));
const licence = fs.readFileSync(path.join(__dirname, '../node_modules/yaml/LICENSE'), 'utf8').trim();
const body = [...mods.values()].map(m => `${m.id}:function(module,exports,require){${m.code}\n}`).join(',\n');
const out = `/*! Skill Desk skill checker. Contains the "yaml" library:\n${licence}\n*/\n(function(){var defs={${body}};var cache={};function req(i){if(!cache[i]){cache[i]={exports:{}};defs[i](cache[i],cache[i].exports,req);}return cache[i].exports;}req(0);})();\n`;
fs.writeFileSync(process.argv[2], out);
console.log(mods.size, 'modules', out.length, 'bytes');
