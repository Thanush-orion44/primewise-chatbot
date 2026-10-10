import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = path.join(root, 'apps/widget/dist/primewise-chatbot.js');
const dest = path.join(root, 'wordpress/primewise-chatbot/assets/primewise-chatbot.js');
if (!existsSync(src)) throw new Error(`Widget bundle missing: ${src}. Run "npm run build -w @pf/widget" first.`);
mkdirSync(path.dirname(dest), { recursive: true });
copyFileSync(src, dest);
console.log(`Copied widget -> ${path.relative(root, dest)}`);
