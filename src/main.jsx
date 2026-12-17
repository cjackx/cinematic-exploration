import React from 'react';
import { createRoot } from 'react-dom/client';
import WorldLoad from './WorldLoad.jsx';
import './styles.css';
// entry point- mount App into index.html and load the shared css
// strictMode adds development checks including an extra effect setup/cleanup cycle
createRoot(document.getElementById('root')).render(<React.StrictMode><WorldLoad /></React.StrictMode>);
