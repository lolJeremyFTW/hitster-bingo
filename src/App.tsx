import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { Navbar } from './components/Navbar';
import { RoomLobby } from './components/RoomLobby';
import { DiscoBallSpinner } from './components/DiscoBallSpinner';
import { HitsterDiscoBall } from './components/HitsterDiscoBall';
import { AnswerBox } from './components/AnswerBox';
import { ClassicGame } from './components/ClassicGame';
import { createInitialState, createPlayer, mergeRoomPlayers, DEFAULT_START_TOKENS, type ClassicGameState } from './utils/classicGame';
import { JoinRoomModal } from './components/JoinRoomModal';
import { useRoom } from './utils/useRoom';
import { describeRoomError } from './utils/roomSession';
import type { Move, Versioned } from './utils/syncedState';
import {
  createRound, drawRound, markableColor, newMoveId, NO_PROGRESS, pickCategory, progressFor, revealRound, spinRound, toggleTile,
  type BingoRound, type RoundProgress,
} from './utils/bingoRound';
import { loadCard, saveCard } from './utils/gameStorage';
import { loadActivePlaylist, upsertPlaylist } from './utils/playlistStore';
import { Timer25s } from './components/Timer25s';
import { BingoGrid } from './components/BingoGrid';
import { VictoryModal } from './components/VictoryModal';
import { RulesModal } from './components/RulesModal';
import { PlaylistStudio } from './components/PlaylistStudio';
import { Scoreboard } from './components/Scoreboard';
import { BlindAudioPlayer } from './components/BlindAudioPlayer';
import { HostRoundPanel } from './components/HostRoundPanel';
import type { BingoTile, CustomPlaylist, CustomTrack, GameMode, GridSize, Language } from './types/hitster';
import { checkBingoWin, generateBoard, getCategoriesForMode, usesHitsterRules } from './utils/bingoEngine';
import { getHitsterCategories } from './data/hitsterCategories';
import { soundEffects } from './utils/soundEffects';
import { getTranslation } from './utils/translations';
import { OFFICIAL_HITSTER_DECK } from './data/hitsterDeck';
import { ArrowLeft, RefreshCw, QrCode, BookOpen, WifiOff } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';

export function App() {
  const [language, setLanguage] = useState<Language>('nl');
  const [isMuted, setIsMuted] = useState(false);
  const [isCampfirePlaying, setIsCampfirePlaying] = useState(false);

  const [activePlaylist, setActivePlaylist] = useState<CustomPlaylist | null>(null);

  // Het lopende spel: spelsoort, spelers en spelstand, met of zonder kamer.
  // Zonder spelsoort staan we in de lobby.
  const room = useRoom();
  const isInGame = room.mode !== null;
  const gameMode = (room.mode ?? 'sideA') as GameMode;
  const isClassicMode = gameMode === 'classic';
  const isHitsterMode = usesHitsterRules(gameMode);
  const localPlayerId = room.myPlayerId ?? '';
  const roomError = describeRoomError(room.error, language);

  // De host runt de tafel. Is die weg, dan mag iedereen het overnemen.
  const host = room.players.find(p => p.isHost);
  const runsTable = room.isHost || !host;

  const [pendingJoinCode, setPendingJoinCode] = useState<string | null>(null);
  /** Wacht op de naam van de host voordat de kamer geopend wordt */
  const [pendingHost, setPendingHost] = useState<{ mode: GameMode; grid: GridSize; code: string } | null>(null);

  // --- Bingo ---
  // De ronde (kleur, nummer, onthulling) is gedeeld; de kaart en de kruisjes
  // zijn van deze speler en worden op dit toestel bewaard
  const round = isInGame && !isClassicMode ? (room.state as BingoRound | null) : null;
  const gridSize = round?.gridSize ?? 4;
  const [tiles, setTiles] = useState<BingoTile[]>([]);
  const [progress, setProgress] = useState<RoundProgress>(NO_PROGRESS);
  /** Van welke speler de kaart hierboven is */
  const [cardOwner, setCardOwner] = useState<string | null>(null);
  // Het nummer dat blind speelt. Blijft op het toestel van de host tot hij het
  // onthult; daarna staat het in de ronde. Een ref, want de discobal draait
  // seconden door en moet aan het eind weten wat er dan klaarligt.
  const secretTrack = useRef<CustomTrack | null>(null);
  const [bingoNotice, setBingoNotice] = useState<string | null>(null);

  const { hasWin, winningIndices } = useMemo(() => checkBingoWin(tiles, gridSize), [tiles, gridSize]);
  const myProgress = progressFor(progress, round);
  const allowedColor = markableColor(progress, round);
  const hitsterCategories = getHitsterCategories(gameMode);
  const activeHitsterCategory = round?.color && !myProgress.satOut
    ? hitsterCategories.find(c => c.color === round.color)
    : undefined;

  // --- Klassiek ---
  const sharedClassic = isInGame && isClassicMode ? (room.state as ClassicGameState | null) : null;
  // Spelers uit de lobby overnemen in de partij, met behoud van wat ze al
  // hebben gewonnen. Wie de kamer verlaat verdwijnt ook uit het spel.
  //
  // De volgorde van de gedeelde spelstaat is hier heilig, zie mergeRoomPlayers.
  const classicState = useMemo(
    () => (sharedClassic && room.players.length > 0 ? mergeRoomPlayers(sharedClassic, room.players) : sharedClassic),
    [sharedClassic, room.players]
  );

  const updateRoom = room.update;

  // Alleen wie de tafel runt schrijft de spelerslijst weg: één schrijver, zodat
  // een telefoon met een oude lijst niemand uit het spel kan gooien
  useEffect(() => {
    if (!runsTable || classicState === sharedClassic) return;
    const members = room.players;
    updateRoom((prev => mergeRoomPlayers(prev as ClassicGameState, members)) as Move<Versioned>);
  }, [runsTable, classicState, sharedClassic, room.players, updateRoom]);

  /** Elke zet in de klassieke modus gaat hierlangs, met of zonder kamer */
  const updateClassic = useCallback(
    (move: Move<ClassicGameState>) => updateRoom(move as unknown as Move<Versioned>),
    [updateRoom]
  );
  const updateRound = useCallback(
    (move: Move<BingoRound>) => updateRoom(move as unknown as Move<Versioned>),
    [updateRoom]
  );

  const [showVictory, setShowVictory] = useState(false);
  const [showRules, setShowRules] = useState(false);
  const [showPlaylistStudio, setShowPlaylistStudio] = useState(false);
  const [showScoreboard, setShowScoreboard] = useState(false);
  const [showQRShare, setShowQRShare] = useState(false);

  const activeTrackDeck = activePlaylist && activePlaylist.tracks.length > 0
    ? activePlaylist.tracks
    : OFFICIAL_HITSTER_DECK;

  // De laatst gebruikte afspeellijst overleeft nu een refresh. Voorheen begon
  // elke sessie op null en viel het spel stil terug op het ingebouwde deck —
  // dat geen Spotify-koppelingen heeft, waardoor het leek alsof de import weg
  // was en je hem opnieuw moest doen.
  useEffect(() => {
    const restored = loadActivePlaylist();
    if (restored) setActivePlaylist(restored);
  }, []);

  /** Elke keuze meteen vastleggen; de "Opslaan"-knop vergeten mag geen dataverlies zijn */
  const handleSelectPlaylist = useCallback((playlist: CustomPlaylist) => {
    setActivePlaylist(playlist);
    upsertPlaylist(playlist);
  }, []);

  useEffect(() => {
    // Handle Spotify OAuth callback first
    const params = new URLSearchParams(window.location.search);
    if (params.has('code')) {
      import('./utils/spotifyAuth').then(({ handleSpotifyCallback }) => {
        handleSpotifyCallback().then((success) => {
          if (success) {
            console.log('[App] Spotify OAuth login successful!');
            // Open PlaylistStudio after successful auth
            setShowPlaylistStudio(true);
          }
        });
      });
      return; // Don't process other params when handling OAuth
    }

    // Niet meteen starten: eerst een naam kiezen, want die vult het scorebord.
    // Welk spel het wordt bepaalt de kamer.
    const linked = params.get('room');
    if (linked) setPendingJoinCode(linked.toUpperCase());
  }, []);

  // Kaart erbij pakken zodra het spel loopt: de bewaarde van deze speler, of een
  // nieuwe. Zo overleven kaart en kruisjes een herlading.
  useEffect(() => {
    if (!round || !localPlayerId || cardOwner === localPlayerId) return;
    const saved = loadCard(localPlayerId);
    const usable = saved?.tiles.length === round.gridSize * round.gridSize ? saved : null;
    setTiles(usable?.tiles ?? generateBoard(
      room.roomCode ?? '', Math.floor(Math.random() * 10000), round.gridSize, gameMode, language, activeTrackDeck
    ));
    setProgress(usable?.progress ?? NO_PROGRESS);
    // Een nummer uit een vorig spel hoort niet bij dit spel
    secretTrack.current = null;
    setCardOwner(localPlayerId);
  }, [round, localPlayerId, cardOwner, room.roomCode, gameMode, language, activeTrackDeck]);

  const ownsCard = !!localPlayerId && cardOwner === localPlayerId;
  useEffect(() => {
    if (ownsCard) saveCard(localPlayerId, { tiles, progress });
  }, [ownsCard, localPlayerId, tiles, progress]);

  // Voortgang rondsturen zodat het scorebord van de anderen meeloopt
  const setScore = room.setScore;
  useEffect(() => {
    if (!ownsCard || !isHitsterMode || !room.roomCode) return;
    setScore({ marked: tiles.filter(t => t.isMarked).length, bingos: hasWin ? 1 : 0 });
  }, [ownsCard, isHitsterMode, room.roomCode, tiles, hasWin, setScore]);

  /** De kamercode uit het adres halen, zodat herladen niet terug naar die kamer wil */
  const forgetLinkedRoom = () => {
    setPendingJoinCode(null);
    if (new URLSearchParams(window.location.search).has('room')) {
      window.history.replaceState({}, document.title, window.location.pathname);
    }
  };

  /** Meedoen aan een bestaande kamer met de gekozen naam. */
  const handleJoinWithName = async (name: string) => {
    if (!pendingJoinCode) return;
    if (await room.joinRoom(pendingJoinCode, name)) setPendingJoinCode(null);
  };

  /** Beginstand van een nieuw spel; meedoen gebruikt altijd de stand uit de kamer */
  const makeStartState = (mode: GameMode, grid: GridSize, name: string, tokens = DEFAULT_START_TOKENS) =>
    (playerId: string): ClassicGameState | BingoRound =>
      mode === 'classic'
        ? createInitialState([createPlayer(playerId, name, true, tokens)], tokens)
        : createRound(grid, usesHitsterRules(mode) ? undefined : getCategoriesForMode(mode, activeTrackDeck)[0]);

  const handleOpenRoom = async (name: string, tokens?: number) => {
    if (!pendingHost) return;
    const { mode, grid, code } = pendingHost;
    // Pas naar het spel als de kamer er echt is; anders blijft het venster
    // staan met de reden erbij
    if (!(await room.openRoom(code, mode, name, makeStartState(mode, grid, name, tokens)))) return;
    setPendingHost(null);
    forgetLinkedRoom();
  };

  const handlePlayLocal = (name: string, tokens?: number) => {
    if (!pendingHost) return;
    const { mode, grid } = pendingHost;
    room.playLocal(mode, name, makeStartState(mode, grid, name, tokens));
    setPendingHost(null);
    forgetLinkedRoom();
  };

  /** Eén uitgang voor alle spelsoorten */
  const handleLeave = () => {
    void room.leave();
    forgetLinkedRoom();
    setTiles([]);
    setCardOwner(null);
    secretTrack.current = null;
    setShowVictory(false);
    setShowQRShare(false);
    setBingoNotice(null);
  };

  const handleTileClick = (index: number) => {
    const tile = tiles[index];
    if (!tile) return;
    setBingoNotice(null);

    // In Hitster-modus mag je alleen een vakje van de aangewezen kleur
    // afkruisen, en alleen als je antwoord goed was. Weghalen mag altijd,
    // voor als iemand zich vergist.
    if (isHitsterMode && !tile.isMarked && (!allowedColor || tile.hitsterColor !== allowedColor)) {
      soundEffects.playTilePop(false);
      return;
    }

    setTiles(toggleTile(tiles, index));
    soundEffects.playTilePop(!tile.isMarked);

    // Elk goed antwoord levert precies één kruisje op
    if (isHitsterMode && !tile.isMarked) setProgress({ ...myProgress, marked: true });
  };

  const handleCallBingo = () => {
    if (hasWin) {
      setBingoNotice(null);
      setShowVictory(true);
      return;
    }
    setBingoNotice(language === 'nl' ? 'Je hebt nog geen volle lijn.' : 'You do not have a full line yet.');
  };

  /** Nieuwe kaart voor deze speler. Meedoen kan weer vanaf de volgende draai. */
  const handleNewRound = () => {
    if (!round) return;
    setTiles(generateBoard(
      room.roomCode ?? '', Math.floor(Math.random() * 10000), round.gridSize, gameMode, language, activeTrackDeck
    ));
    setProgress({ roundId: round.roundId, correct: false, marked: false, satOut: true });
    setShowVictory(false);
    setBingoNotice(null);
  };

  const roundId = round?.roundId;
  const handleVerdict = useCallback((correct: boolean) => {
    if (roundId === undefined) return;
    setProgress(p => (
      p.roundId === roundId && p.correct === correct
        ? p
        : { roundId, correct, marked: p.roundId === roundId && p.marked }
    ));
  }, [roundId]);

  const roomUrl = `${window.location.origin}${window.location.pathname}?room=${room.roomCode ?? ''}`;

  // Een onderbreking eerlijk tonen; het spel zelf gaat gewoon door
  const connectionBanner = isInGame && room.roomCode && room.status === 'offline' && (
    <div role="status" className="flex items-center gap-2 px-3 py-2 rounded-xl bg-amber-500/15 border border-amber-500/40 text-[11px] font-bold text-amber-200">
      <WifiOff className="w-4 h-4 shrink-0" />
      {language === 'nl'
        ? 'Geen verbinding met de kamer. Je zetten gaan mee zodra de verbinding terug is.'
        : 'No connection to the room. Your moves will be sent once the connection is back.'}
    </div>
  );
  const localLabel = language === 'nl' ? 'Op dit toestel' : 'On this device';
  const waitingForState = (
    <p className="p-6 text-center text-sm text-slate-300">
      {language === 'nl' ? 'Wachten tot de host het spel klaarzet…' : 'Waiting for the host to set up the game…'}
    </p>
  );

  // Klassieke modus speelt fullscreen: geen navbar, geen footer, geen marges.
  // Op een horizontaal gehouden telefoon is elke pixel nodig voor de tijdlijn.
  if (isClassicMode && isInGame) {
    return (
      <div className="fixed inset-0 bg-slate-950 text-slate-100 flex flex-col font-sans overflow-hidden">
        <div className="flex items-center justify-between px-3 py-2 border-b border-slate-800 shrink-0">
          <button
            onClick={handleLeave}
            className="p-1.5 rounded-lg bg-slate-900 border border-slate-700 text-slate-400 hover:text-white"
            title={language === 'nl' ? 'Kamer verlaten' : 'Leave room'}
          >
            <ArrowLeft className="w-4 h-4" />
          </button>

          <span className="font-black text-sm text-amber-300 tracking-wide">HITSTER</span>

          <div className="flex items-center gap-1.5">
            <button
              onClick={() => setShowScoreboard(true)}
              className="px-2 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-[11px] font-bold text-amber-300"
            >
              {room.roomCode ? `#${room.roomCode}` : localLabel}
            </button>
            {room.roomCode && (
              <button
                onClick={() => setShowQRShare(true)}
                className="p-1.5 rounded-lg bg-slate-900 border border-slate-700 text-slate-400 hover:text-white"
              >
                <QrCode className="w-4 h-4" />
              </button>
            )}
            <button
              onClick={() => setShowRules(true)}
              className="p-1.5 rounded-lg bg-slate-900 border border-slate-700 text-slate-400 hover:text-white"
            >
              <BookOpen className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-1.5 sm:p-3 space-y-2">
          {connectionBanner}
          {classicState ? (
            <ClassicGame
              state={classicState}
              setState={updateClassic}
              tracks={activeTrackDeck}
              language={language}
              localPlayerId={localPlayerId}
            />
          ) : waitingForState}
        </div>

        {showScoreboard && (
          <Scoreboard
            language={language}
            onClose={() => setShowScoreboard(false)}
            roomPlayers={room.players}
            roomCode={room.roomCode}
            roomStatus={room.status}
            roomError={roomError}
            myPlayerId={room.myPlayerId}
          mode={isClassicMode ? 'classic' : 'bingo'}
          bingoStats={room.liveScores}
            liveStats={Object.fromEntries((classicState?.players ?? []).map(p => [
              p.id, { cards: p.timeline.length, tokens: p.tokens },
            ]))}
          />
        )}
        {showRules && (
          <RulesModal language={language} gameMode={gameMode} onClose={() => setShowRules(false)} />
        )}
        {showQRShare && (
          <div
            className="fixed inset-0 z-50 bg-slate-950/90 backdrop-blur-md flex items-center justify-center p-4"
            onClick={() => setShowQRShare(false)}
          >
            <div className="bg-slate-900 border border-amber-500/40 rounded-3xl p-6 text-center" onClick={e => e.stopPropagation()}>
              <h3 className="font-black text-lg text-amber-200 mb-3">
                #{room.roomCode}
              </h3>
              <div className="bg-white p-3 rounded-2xl inline-block">
                <QRCodeSVG value={roomUrl} size={180} />
              </div>
              <p className="text-[11px] text-slate-400 mt-3 max-w-[15rem]">
                {language === 'nl'
                  ? 'Laat anderen dit scannen. Ze kiezen een naam en staan meteen op het scorebord.'
                  : 'Let others scan this. They pick a name and appear on the scoreboard.'}
              </p>
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col font-sans selection:bg-amber-500 selection:text-slate-950">
      <div className="fixed inset-0 pointer-events-none overflow-hidden z-0">
        <div className="absolute top-1/4 left-10 w-72 h-72 bg-amber-600/10 rounded-full blur-3xl animate-pulse" />
        <div className="absolute bottom-10 right-10 w-96 h-96 bg-orange-600/10 rounded-full blur-3xl animate-pulse" />
      </div>

      <Navbar
        language={language}
        onLanguageChange={setLanguage}
        isMuted={isMuted}
        onToggleMute={() => setIsMuted(soundEffects.toggleMute())}
        isCampfirePlaying={isCampfirePlaying}
        onToggleCampfire={() => setIsCampfirePlaying(soundEffects.toggleCampfireCrackle())}
        onOpenRules={() => setShowRules(true)}
        onOpenPlaylistStudio={() => setShowPlaylistStudio(true)}
        onOpenScoreboard={() => setShowScoreboard(true)}
        roomCode={room.roomCode ?? undefined}
      />

      <main className="flex-1 max-w-5xl w-full mx-auto p-4 sm:p-6 z-10">
        {!isInGame ? (
          <RoomLobby
            language={language}
            // Eerst een naam kiezen; die staat straks op ieders scorebord
            onStartGame={(mode, grid, code) => { room.clearError(); setPendingHost({ mode, grid, code }); }}
            // Ook via een ingetypte code eerst een naam kiezen; anders sta je
            // op niemands scorebord en weet de app de modus van de kamer niet
            onJoinRoom={(code) => { room.clearError(); setPendingJoinCode(code); }}
            roomsAvailable={room.serverAvailable}
            message={roomError}
            onOpenPlaylistStudio={() => setShowPlaylistStudio(true)}
          />
        ) : (
          <div className="space-y-6 animate-fade-in">
            <div className="flex items-center justify-between bg-slate-900/80 border border-slate-800 p-3 rounded-2xl backdrop-blur-md">
              <button
                onClick={handleLeave}
                className="px-3 py-1.5 rounded-xl bg-slate-800 text-slate-300 hover:text-white font-bold text-xs flex items-center gap-1.5 transition-all border border-slate-700"
              >
                <ArrowLeft className="w-4 h-4" />
                <span>
                  {room.roomCode
                    ? (language === 'nl' ? 'Kamer Verlaten' : 'Leave Game')
                    : (language === 'nl' ? 'Spel stoppen' : 'Stop game')}
                </span>
              </button>

              <div className="flex items-center gap-2">
                {room.roomCode ? (
                  <button
                    onClick={() => setShowQRShare(true)}
                    className="px-3 py-1.5 rounded-xl bg-amber-500/20 text-amber-300 font-bold text-xs border border-amber-500/30 flex items-center gap-1 hover:bg-amber-500/30"
                  >
                    <QrCode className="w-3.5 h-3.5" />
                    <span>#{room.roomCode}</span>
                  </button>
                ) : (
                  <span className="text-xs font-bold text-slate-400">{localLabel}</span>
                )}

                <button
                  onClick={handleNewRound}
                  className="p-2 rounded-xl bg-slate-800 text-slate-300 hover:text-white border border-slate-700"
                  title={getTranslation(language, 'newRound')}
                >
                  <RefreshCw className="w-4 h-4" />
                </button>
              </div>
            </div>

            {connectionBanner}

            {!round ? waitingForState : (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              <div className="space-y-6 lg:col-span-1">
                {isHitsterMode ? (
                  <HitsterDiscoBall
                    categories={hitsterCategories}
                    activeColor={activeHitsterCategory?.color}
                    onColorSelected={(color) => {
                      const trackWaiting = secretTrack.current !== null;
                      const moveId = newMoveId();
                      updateRound(prev => spinRound(prev, color, trackWaiting, moveId));
                    }}
                    language={language}
                    disabled={!runsTable}
                    disabledLabel={host && (language === 'nl' ? `${host.name} draait` : `${host.name} spins`)}
                  />
                ) : (
                  <DiscoBallSpinner
                    categories={getCategoriesForMode(gameMode, activeTrackDeck)}
                    activeCategory={round.category}
                    onCategorySelected={(category) => updateRound(prev => pickCategory(prev, category))}
                    language={language}
                    disabled={!runsTable}
                    disabledLabel={host && (language === 'nl' ? `${host.name} draait` : `${host.name} spins`)}
                  />
                )}
                {runsTable ? (
                  <BlindAudioPlayer
                    tracks={activeTrackDeck}
                    language={language}
                    onTrackDrawn={(track) => {
                      secretTrack.current = track;
                      const moveId = newMoveId();
                      updateRound(prev => drawRound(prev, moveId));
                    }}
                    onRevealChange={(revealed) => {
                      const track = secretTrack.current;
                      if (!revealed || !track) return;
                      updateRound(prev => revealRound(prev, track));
                      secretTrack.current = null;
                    }}
                  />
                ) : (
                  <HostRoundPanel
                    language={language}
                    hostName={host?.name ?? 'De host'}
                    hasTrack={round.hasTrack}
                    track={round.track}
                  />
                )}
                <Timer25s language={language} />
              </div>

              <div className="lg:col-span-2">
                {isHitsterMode && (
                  <AnswerBox
                    key={round.roundId}
                    category={activeHitsterCategory}
                    hasTrack={round.hasTrack}
                    track={round.track}
                    language={language}
                    onVerdict={handleVerdict}
                    waitingText={
                      myProgress.satOut
                        ? (language === 'nl' ? 'Nieuwe kaart. Je doet weer mee vanaf de volgende draai.' : 'New card. You are back in from the next spin.')
                        : !runsTable
                        ? (language === 'nl' ? `Wachten tot ${host?.name} aan de discobal draait.` : `Waiting for ${host?.name} to spin the disco ball.`)
                        : undefined
                    }
                  />
                )}
                <BingoGrid
                  tiles={tiles}
                  gridSize={gridSize}
                  winningIndices={winningIndices}
                  onTileClick={handleTileClick}
                  onCallBingo={handleCallBingo}
                  hasWin={hasWin}
                  language={language}
                  // Pas ná het onthullen bekend, anders verklapt de
                  // gok-feedback het antwoord tijdens de 25 seconden
                  actualYear={round.track?.year}
                  roundKey={round.roundId}
                  hideYearGuess={isHitsterMode}
                  markableColor={allowedColor}
                  notice={bingoNotice}
                />
              </div>
            </div>
            )}
          </div>
        )}
      </main>

      <footer className="py-4 text-center text-xs text-slate-500 z-10 border-t border-slate-900">
        <p>Hitster Bingo Campfire Edition • Smart Playlist Optimizer • Ready for Vercel ⛺🎶</p>
      </footer>

      {showVictory && (
        <VictoryModal
          language={language}
          onClose={() => setShowVictory(false)}
          onNewRound={handleNewRound}
        />
      )}

      {showRules && <RulesModal language={language} onClose={() => setShowRules(false)} />}

      {showPlaylistStudio && (
        <PlaylistStudio
          language={language}
          onClose={() => setShowPlaylistStudio(false)}
          onSelectPlaylist={handleSelectPlaylist}
        />
      )}

      {showScoreboard && (
        <Scoreboard
          language={language}
          onClose={() => setShowScoreboard(false)}
          roomPlayers={room.players}
          roomCode={room.roomCode}
          roomStatus={room.status}
          roomError={roomError}
          myPlayerId={room.myPlayerId}
          mode={isClassicMode ? 'classic' : 'bingo'}
          bingoStats={room.liveScores}
          // Kaarten en munten komen uit de lopende klassieke partij
          liveStats={classicState
            ? Object.fromEntries(classicState.players.map(p => [
                p.id, { cards: p.timeline.length, tokens: p.tokens },
              ]))
            : undefined}
        />
      )}

      {pendingJoinCode && !isInGame && !room.restoring && (
        <JoinRoomModal
          roomCode={pendingJoinCode}
          language={language}
          status={room.status}
          error={roomError}
          onJoin={handleJoinWithName}
          onCancel={() => { forgetLinkedRoom(); room.clearError(); }}
        />
      )}

      {pendingHost && (
        <JoinRoomModal
          isHost
          showTokenSetting={pendingHost.mode === 'classic'}
          roomCode={pendingHost.code}
          language={language}
          status={room.status}
          error={roomError ?? (room.serverAvailable === false
            ? describeRoomError({ kind: 'offline', detail: '' }, language)
            : null)}
          onJoin={handleOpenRoom}
          onPlayLocal={room.error || room.serverAvailable === false ? handlePlayLocal : undefined}
          onCancel={() => { setPendingHost(null); room.clearError(); }}
        />
      )}

      {showQRShare && (
        <div className="fixed inset-0 z-50 bg-slate-950/85 backdrop-blur-md flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-amber-500/40 rounded-3xl p-6 max-w-sm w-full text-center text-slate-100 shadow-2xl relative">
            <h3 className="font-black text-lg text-amber-200 mb-1">
              Kamer Code / Room Code: <span className="font-mono text-amber-400">#{room.roomCode}</span>
            </h3>
            <p className="text-xs text-slate-400 mb-4">
              Scan met je telefoon camera om direct mee te doen!
            </p>
            <div className="bg-white p-4 rounded-2xl inline-block shadow-inner mb-4">
              <QRCodeSVG value={roomUrl} size={180} level="M" />
            </div>
            <button
              onClick={() => setShowQRShare(false)}
              className="w-full py-2.5 rounded-xl bg-amber-500 text-slate-950 font-bold text-xs uppercase"
            >
              {getTranslation(language, 'close')}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export default App;
