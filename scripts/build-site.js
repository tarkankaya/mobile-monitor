const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const files = { 'index.html':'android-ecommerce-event-viewer.html', 'script-builder.js':'script-builder.js', 'script-builder.css':'script-builder.css', 'monitor-transport.js':'monitor-transport.js' };
function buildSite(destination = path.join(root, 'dist'), { pages = false } = {}) {
  const target = path.resolve(destination);
  if (!target.startsWith(root + path.sep)) throw new Error('Site çıktısı proje klasöründe olmalı.');
  fs.mkdirSync(target, { recursive:true });
  for (const [output, input] of Object.entries(files)) {
    if (output === 'index.html') {
      // Relative assets work at both / and a GitHub project path such as /mobile-monitor/.
      const html = fs.readFileSync(path.join(root, input), 'utf8').replace(/(src|href)="\/(script-builder\.(?:js|css)|monitor-transport\.js)"/g, '$1="./$2"');
      fs.writeFileSync(path.join(target, output), html);
    } else fs.copyFileSync(path.join(root, input), path.join(target, output));
  }
  if (pages) fs.writeFileSync(path.join(target, '.nojekyll'), '');
  return [...Object.keys(files), ...(pages ? ['.nojekyll'] : [])];
}
if (require.main === module) {
  const pages = process.argv.includes('--pages'), directory = pages ? 'docs' : 'dist';
  console.log(`Site hazır: ${directory}/ (${buildSite(path.join(root, directory), { pages }).length} yayın dosyası)`);
}
module.exports = { buildSite };
