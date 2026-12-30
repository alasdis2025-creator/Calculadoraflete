interface Known { id: string; plate: string; model?: string | null }

/** Cómo se lo nombra: la descripción que le puso la oficina; sin ella, la chapa. */
export const truckTitle = (t: { plate: string; model?: string | null; truckName?: string | null }): string => t.truckName?.trim() || t.model?.trim() || t.plate;
/** Un viaje guardado solo tiene la chapa: el nombre sale de los camiones conocidos por el teléfono. */
export const nameById = (trucks: readonly Known[] | undefined, id: string, plate: string): string => truckTitle(trucks?.find((k) => k.id === id) ?? { plate });
/** Los que todavía no la tienen se guardan como SINCHAPA más un número. */
export const plateText = (p: string): string => (/^SINCHAPA\d+$/.test(p) ? 'Sin chapa' : p);
/** Lo que va debajo del nombre, sin repetirlo. */
export const truckNote = (t: { plate: string; brand?: string | null; model?: string | null }): string => [truckTitle(t) === t.plate ? null : plateText(t.plate), t.brand].filter(Boolean).join(' · ');
