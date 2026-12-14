/**
 * Image optimisation script.
 * Run once: node scripts/optimize-images.js
 *
 * Outputs WebP versions of the two login-page images alongside the originals.
 * Vite will pick up the .webp files; the JSX imports are updated separately.
 */

import sharp from 'sharp'
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const SRC = resolve(__dirname, '../src')

const tasks = [
  {
    input: resolve(SRC, 'simbulan-building-enhanced.png'),
    output: resolve(SRC, 'simbulan-building-enhanced.webp'),
    // Display width in CSS is ~50vw, max ~760px on wide screens
    width: 1200,
    quality: 82,
    label: 'Building photo',
  },
  {
    input: resolve(SRC, 'viber_image_2026-12-01_13-03-53-342.png'),
    output: resolve(SRC, 'viber_image_2026-12-01_13-03-53-342.webp'),
    // Corner logo — displayed at ~80px
    width: 240,
    quality: 90,
    label: 'Logo',
  },
]

for (const task of tasks) {
  const before = readFileSync(task.input).length
  await sharp(task.input)
    .resize({ width: task.width, withoutEnlargement: true })
    .webp({ quality: task.quality })
    .toFile(task.output)
  const after = readFileSync(task.output).length
  const saving = (((before - after) / before) * 100).toFixed(1)
  console.log(`✓ ${task.label}: ${(before / 1024).toFixed(0)} KB → ${(after / 1024).toFixed(0)} KB (${saving}% smaller)`)
}

console.log('\nDone. Update JSX imports to use the .webp filenames.')
