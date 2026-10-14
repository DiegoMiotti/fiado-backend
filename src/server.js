import { createServer } from 'node:http';
import { loadConfig } from './config.js';
import { createHandler } from './app.js';
const config = loadConfig();
const server = createServer(createHandler(config));
server.requestTimeout = 60000;
server.headersTimeout = 15000;
server.listen(Number(process.env.PORT || 3000), () => console.log('Fiado API iniciada'));
