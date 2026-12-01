# Barre de Contrôle Adaptative « Noyau Cristal »

Composant unifié (`CrystalControlDock`) remplaçant les anciens docks séparés (`VoiceAssistantDock` + `MeetingControlDock`).  
Conçu pour rester **quasi invisible au repos (~48 px)** tout en se **métamorphosant physiquement par GSAP** selon le contexte d'écran (`Tâches`, `Questions`, `Vue Réunion`) et l'état de l'assistant vocal IA (`idle` / `recording` / `analyzing`).

---

## 1. Principes visuels non négociables

1. **Un seul organisme flottant** : ne jamais réintroduire de deuxième dock ou bouton flottant parallèle (ex. pas de FAB vocal séparé en bas à droite). Toute action globale contextuelle s'ajoute comme **satellite** dans `CrystalControlDock`.
2. **Anneau de progression périmétrique (`ringRatio`)** :
   - **`Tâches` (`#2563eb`)** : `sprint_progress.done / sprint_progress.total` du sprint actif pour le responsable sélectionné (`me`, associé spécifique ou `all`), hors filtres secondaires.
   - **`Questions` (`#d97706`)** : `answered_progress.with_answers / answered_progress.total` (questions ayant reçu au moins une proposition de réponse / total des questions posées pour l'associé sélectionné ou `all`).
   - **`Vue Réunion` (`#0ea5e9`)** : progression du scroll à travers les sections des associés, puis jauge de maintien (`400 ms`) sur mobile lors d'un appui long.
3. **Minimalisme radical au repos** :
   - **Desktop (`lg+`, `>= 1024px`)** : un unique cristal rond (`48×48px`) centré verticalement à gauche (`left-3`, `min-[1520px]:left-[max(1rem,calc(50%-47rem))]`) avec l'orbe WebGL `FluidOrb` (`33px`) et l'anneau de progression périmétrique.
   - **Mobile (`< 1024px`) — Option A « Orbe ancrée » + Swipe Option 3** : une unique pilule `48×48 px` centrée en bas au-dessus du `safe-area-inset-bottom`. Un **appui rapide (`< 400 ms`)** lance la dictée IA ; un **glissement horizontal rapide (`< 400 ms`, `≥ 24 px`)** déploie deux ailettes latérales `T / Q / R` avec flash d'accent et bascule vers l'onglet suivant (glisser gauche) ou précédent (glisser droite) avec transition **Prisme 3D** (`340 ms`) sur la fenêtre (`usePrismTabStage`) ; un **maintien (`≥ 400 ms`, jauge circulaire animée sur l’anneau)** déploie l’orbite des satellites **juste au-dessus** sans déplacer l’orbe sous le pouce — permettant soit de **glisser puis relâcher** sur un satellite pour l’exécuter immédiatement (zoom GSAP + infobulle au-dessus du doigt), soit de relâcher pour laisser le panneau ouvert et cliquer ensuite. En lecture seule (sans accès vocal), un tap court déplie directement l’orbite.
4. **Budget de densité par vue** : limiter l'orbite à **3 à 6 satellites maximum** par onglet. Chaque satellite reste un cercle `32×32px` (`h-8 w-8`) avec infobulle latérale discrète sur Desktop (`left-full ml-3`) — jamais de texte permanent dans la barre.
5. **Lisibilité Liquid Glass sans transparence excessive** : utiliser exclusivement les classes `.cdh-crystal-dock` (`--cdh-dock-bg` à ~89%) et `.cdh-crystal-dock-elevated` (~96%) ainsi que `.cdh-dock-primary` / `.cdh-dock-badge`. Ne **jamais** utiliser de classes Tailwind `dark:*` non liées à `[data-theme="dark"]` dans ce module pour éviter tout conflit avec le mode sombre système.

---

## 2. Grammaire d'animation & Motion Design (GSAP + WebGL)

| Élément | Comportement attendu | Ce qu'il faut éviter |
| --- | --- | --- |
| **Métamorphose capsule (`useLivingCapsule`)** | Mesurer la boîte réelle avant/après (`offsetWidth`/`offsetHeight`) puis interpoler avec GSAP (`0.42s back.out(1.22)` à l'ouverture, `0.24s power2.out` asymétrique à la fermeture). | Animer manuellement `max-height` ou `padding` en CSS pur avec des délais figés. |
| **Éclosion des satellites** | Cascade rapide `stagger: 0.038s` (`scale: 0.55 -> 1`, `opacity: 0 -> 1`). | Faire dépasser la durée totale de cascade au-delà de `~300ms`. |
| **Attraction magnétique (`useMagnetElement`)** | `gsap.quickTo` subtil (`maxOffset <= 4.5px`) uniquement pour le cristal central sur pointeur fin (`pointer: fine`). | Appliquer un aimant sur écrans tactiles ou sur des cibles adjacentes qui risquent de glisser sous le curseur. |
| **BorderBeam & Shimmer IA** | `DockBorderBeam` et `cdh-ai-shimmer` sont **strictement réservés** aux états vocaux actifs (`recording` et `analyzing`). | Activer le faisceau lumineux ou un halo néon en permanence au repos. |
| **FluidOrb WebGL** | Respiration calme (`u_energy = 0.14`) teintée selon l'onglet (`#2563eb` Tâches, `#d97706` Questions, `#0ea5e9` Réunion), corail vif en dictée (`1.45`), cyan en analyse (`1.80`). Se met en pause automatiquement si `document.hidden` ou `prefers-reduced-motion`. | Multiplier les canvas WebGL dans la page (un seul `<FluidOrb />` monté dans le DOM). |
| **Accessibilité (`prefers-reduced-motion`)** | Suppression des translations/cascades, orb WebGL figée sur une frame calme, retour d'état conservé par couleur et libellé. | Couper totalement l'indicateur d'état d'enregistrement ou d'analyse. |

---

## 3. Comment faire évoluer la barre proprement

### Ajouter une action sur un onglet existant (`Tâches`, `Questions`)
1. Passer les données/callbacks nécessaires en props à `CrystalControlDock` depuis [App.tsx](file:///Users/chris/Desktop/kanban/frontend/src/App.tsx).
2. Ajouter l'entrée `SatelliteAction` correspondante dans le `useMemo` de [CrystalControlDock.tsx](file:///Users/chris/Desktop/kanban/frontend/src/components/dock/CrystalControlDock.tsx), en veillant à :
   - Fournir un `aria-label` explicite en français (et `aria-keyshortcuts` si un raccourci existe).
   - Limiter les badges numériques aux compteurs réellement actionnables (`tabular-nums`).
   - Respecter l'accent unique de la vue (`var(--cdh-accent)` ou `#d97706` pour un filtre actif).

### Connecter une nouvelle vue / sous-onglet dynamique
1. Étendre `CrystalDockContext` ([CrystalDockContext.tsx](file:///Users/chris/Desktop/kanban/frontend/src/components/dock/CrystalDockContext.tsx)) plutôt que de monter un dock local dans la sous-vue.
2. Synchroniser l'état via un hook dédié équivalent à `useCrystalDockMeetingSync` qui nettoie automatiquement son état au démontage.

### Préserver le dégagement de la zone de contenu
- Sur **Desktop (`lg` à `1439px`)**, conserver `lg:pl-[4.75rem]` dans `<main>` de `App.tsx` pour laisser le cristal de `48px` flotter dans la gouttière sans masquer la première colonne Kanban ni les cartes Réunion.
- Sur **Mobile (`< 1024px`)**, veiller à conserver le dégagement inférieur (`pb-[calc(4.75rem+env(safe-area-inset-bottom))]`) et l'offset `hasBottomDock` sur `ToastContainer`.
- Ne **jamais** placer `overflow-hidden` directement sur le conteneur `auraRef` qui porte les infobulles et badges (la piste `DockBorderBeam` gère son propre masquage `overflow-hidden` interne).
