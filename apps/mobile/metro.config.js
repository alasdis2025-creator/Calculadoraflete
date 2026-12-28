const path = require('node:path');
const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);
const core = path.resolve(__dirname, '../../packages/core');

// @alas/core vive fuera de este paquete y no tiene dependencias. No se instala: se apunta a su código.
config.watchFolders = [...(config.watchFolders ?? []), core];
config.resolver.extraNodeModules = { ...config.resolver.extraNodeModules, '@alas/core': core };
// Nada se toma del node_modules de la raíz: ahí hay otra versión de React.
config.resolver.blockList = [config.resolver.blockList ?? []].flat().concat(new RegExp(`^${path.resolve(__dirname, '../../node_modules').replace(/[\\/.*+?^${}()|[\]]/g, '\\$&')}[\\\\/].*`));
module.exports = config;
