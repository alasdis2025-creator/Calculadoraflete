import { Switch } from './kit.tsx';
import { setSound, useSound } from './sound.ts';

export const SoundSwitch = () => <Switch label="Sonidos" on={useSound()} onChange={setSound} />;
