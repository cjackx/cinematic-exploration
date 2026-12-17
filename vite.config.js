import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
// Enable React JSX support and development refresh in the Vite build tool.
export default defineConfig({ plugins: [react()] });
