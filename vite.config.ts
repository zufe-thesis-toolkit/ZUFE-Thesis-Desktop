import { defineConfig } from 'vite';
import tailwindcss from '@tailwindcss/vite';
export default defineConfig({ plugins:[tailwindcss()], base: './', clearScreen: false, server: { host:'127.0.0.1', port:1420, strictPort:true }, worker: {format:'es'} });
