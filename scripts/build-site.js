const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const files = { 'index.html':'android-ecommerce-event-viewer.html', 'script-builder.js':'script-builder.js', 'script-builder.css':'script-builder.css', 'monitor-transport.js':'monitor-transport.js' };
function buildSite(destination = path.join(root, 'dist')) {
  const target = path.resolve(destination);
  if (!target.startsWith(root + path.sep)) throw new Error('Site çıktısı proje klasöründe olmalı.');
  fs.mkdirSync(target, { recursive:true });
  for (const [output, input] of Object.entries(files)) fs.copyFileSync(path.join(root, input), path.join(target, output));
  return Object.keys(files);
}
if (require.main === module) console.log(`Site hazır: dist/ (${buildSite().length} arayüz dosyası)`);
module.exports = { buildSite };
