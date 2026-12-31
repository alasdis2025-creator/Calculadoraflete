import { Bell } from 'lucide-react';
import { PushSettings } from '../../shell/PushSettings.tsx';
import { SoundSwitch } from '../../ui/SoundSwitch.tsx';
import { SectionHead } from './Catalog.tsx';

export function Notifications() {
  return <>
    <SectionHead title="Notificaciones" />
    <section className="card max-w-lg">
      <header className="flex min-h-14 items-center gap-3 border-b border-ink-100 px-5"><span aria-hidden className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-brand-50 text-brand-700"><Bell size={17} /></span><h3 className="text-sm font-semibold text-ink-900">En este equipo</h3></header>
      <div className="px-5 py-2"><PushSettings fallback={<p className="py-2 text-body text-ink-600">No disponibles en este navegador.</p>} /><SoundSwitch /></div>
    </section>
  </>;
}
