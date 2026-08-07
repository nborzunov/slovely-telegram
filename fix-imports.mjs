import fs from 'fs';
import path from 'path';

const files = [
  'application/settings-service.ts',
  'application/jobs.ts',
  'application/translator.ts',
  'core/constants.ts',
  'core/models.ts',
  'infrastructure/rest-client.ts',
  'infrastructure/telegram-file-store.ts',
  'infrastructure/admin-notify.ts',
  'infrastructure/config.ts',
  'presentation/formatters.ts',
  'presentation/keyboards.ts',
  'presentation/commands.ts',
  'presentation/bot.ts',
  'main.ts'
];

const moduleToDir = {
  'settings-service': 'application',
  'jobs': 'application',
  'translator': 'application',
  'constants': 'core',
  'models': 'core',
  'rest-client': 'infrastructure',
  'telegram-file-store': 'infrastructure',
  'admin-notify': 'infrastructure',
  'config': 'infrastructure',
  'formatters': 'presentation',
  'keyboards': 'presentation',
  'commands': 'presentation',
  'bot': 'presentation',
  'api': 'generated'
};

const srcPath = path.join(process.cwd(), 'typescript/src');

function getRelativeImportPath(fromFile, toModule) {
  const fromDir = path.dirname(fromFile);
  const toDir = moduleToDir[toModule];
  if (!toDir) return `./${toModule}.js`; // Fallback
  
  const relPath = path.relative(path.join(srcPath, fromDir), path.join(srcPath, toDir, `${toModule}.js`));
  return relPath.startsWith('.') ? relPath : `./${relPath}`;
}

function processFile(filePath) {
  const fullPath = path.join(srcPath, filePath);
  if (!fs.existsSync(fullPath)) return;
  
  let content = fs.readFileSync(fullPath, 'utf8');
  
  content = content.replace(/from "(\.\.?\/[^"]+)\.js"/g, (match, p1) => {
    const importedModule = path.basename(p1);
    const newPath = getRelativeImportPath(filePath, importedModule);
    return `from "${newPath}"`;
  });
  
  fs.writeFileSync(fullPath, content);
}

files.forEach(processFile);
console.log('Imports fixed.');
