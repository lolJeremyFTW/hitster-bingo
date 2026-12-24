import React from 'react';
import { Calendar, Music2, User, Volume2 } from 'lucide-react';
import type { CustomTrack, Language } from '../types/hitster';

interface HostRoundPanelProps {
  language: Language;
  hostName: string;
  hasTrack: boolean;
  /** Gevuld zodra de host het nummer onthult */
  track: CustomTrack | null;
}

/** Op de telefoon van een gast: het nummer komt bij de host vandaan. */
export const HostRoundPanel: React.FC<HostRoundPanelProps> = ({ language, hostName, hasTrack, track }) => {
  const isNl = language === 'nl';

  return (
    <div className="bg-slate-900/90 border border-purple-500/30 rounded-2xl p-4 text-left">
      {track ? (
        <div className="space-y-1.5 text-xs text-slate-300">
          <p className="font-black text-base text-yellow-200 flex items-center gap-1.5">
            <Music2 className="w-4 h-4 text-purple-400 shrink-0" />{track.title}
          </p>
          <p className="flex items-center gap-1.5"><User className="w-4 h-4 text-purple-400 shrink-0" />{track.artist}</p>
          {track.year && (
            <p className="flex items-center gap-1.5 text-amber-300 font-extrabold">
              <Calendar className="w-4 h-4 shrink-0" />{track.year}
            </p>
          )}
        </div>
      ) : (
        <p className="text-xs font-bold text-slate-300 flex items-center gap-1.5">
          <Volume2 className="w-4 h-4 text-purple-400 shrink-0" />
          {hasTrack
            ? (isNl ? `${hostName} speelt het nummer af en onthult het straks.` : `${hostName} plays the song and reveals it later.`)
            : (isNl ? `${hostName} speelt een nummer of een Hitster-kaart.` : `${hostName} plays a song or a Hitster card.`)}
        </p>
      )}
    </div>
  );
};
