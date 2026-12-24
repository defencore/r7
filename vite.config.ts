import { readFileSync } from 'node:fs'
import { defineConfig } from 'vite'
import { exampleFilename, rockets } from './src/data/examples'

const publicFiles = [
  'r7.svg',
  'places.gz',
  'examples/motors.eng',
  ...rockets.map((rocket) => 'examples/' + exampleFilename(rocket)),
]

export default defineConfig({
  base: './',
  // Vite normally copies all of public/, including files ignored by Git.
  plugins: [
    {
      name: 'r7-public-assets',
      apply: 'build',
      generateBundle() {
        for (const fileName of publicFiles) {
          const source = readFileSync(new URL('./public/' + fileName, import.meta.url))
          this.emitFile({ type: 'asset', fileName, source })
        }
      },
    },
  ],
  build: {
    copyPublicDir: false,
    rollupOptions: { output: { manualChunks: { three: ['three'], react: ['react', 'react-dom'] } } },
    chunkSizeWarningLimit: 650,
  },
})
