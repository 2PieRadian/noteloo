export type BlogBlock =
  | { type: 'paragraph'; text: string }
  | { type: 'subheading'; text: string }
  | {
      type: 'callout';
      tone: 'primary' | 'secondary' | 'success';
      title: string;
      text: string;
    }
  | {
      type: 'steps';
      items: Array<{ title: string; description: string }>;
    }
  | {
      type: 'comparison';
      columns: [string, string, string];
      rows: Array<[string, string, string]>;
    }
  | {
      type: 'bullets';
      items: Array<{ lead: string; text: string }>;
    };

export interface BlogSection {
  id: string;
  title: string;
  blocks: BlogBlock[];
}

export interface BlogPost {
  slug: string;
  title: string;
  description: string;
  date: string;
  readingTime: string;
  tags: string[];
  coverImage: string;
  coverAlt: string;
  author: {
    name: string;
    role: string;
    initials: string;
  };
  sections: BlogSection[];
}

export const BLOG_POSTS: ReadonlyArray<BlogPost> = [
  {
    slug: 'how-we-optimized-browser-video-and-studio-audio-rendering',
    title: 'How We Made Browser Video & Studio Audio Exports Dramatically Faster — Without Losing Quality',
    description:
      'A complete, plain-English journey from digital audio and video fundamentals to the exact bottlenecks that froze exports at 8% and 18% — and how we rebuilt both pipelines from the ground up.',
    date: 'December 15, 2026',
    readingTime: '12 min read',
    tags: ['Audio Engine', 'Video Rendering', 'Performance', 'Architecture'],
    coverImage: '/blog/rendering-optimization-cover.jpg',
    coverAlt: 'Acoustic soundwaves transforming into crisp parallel video frames above dark piano keys',
    author: {
      name: 'Noteloo Engineering',
      role: 'Audio & Graphics Team',
      initials: 'NE',
    },
    sections: [
      {
        id: 'the-basics-what-happens-on-export',
        title: 'Start From Zero: What Happens When You Click Export?',
        blocks: [
          {
            type: 'paragraph',
            text: 'Before diving into why exports used to hang and how we made them dramatically faster, it helps to build a crystal-clear picture of what Noteloo is actually doing inside your browser tab. Unlike a simple video player that streams a pre-made movie from a server, Noteloo is an entire recording studio and 3D animation workstation running locally on your computer.',
          },
          {
            type: 'paragraph',
            text: 'Everything begins with a MIDI file. A common misconception is that a MIDI file contains sound. It does not — a MIDI file is digital sheet music. It is a tiny list of timestamped instructions such as: "At 1.24 seconds, press Middle C with medium-strong force; press the sustain pedal down; release the key half a second later." That is why a three-minute piano concerto takes only a few kilobytes as a MIDI file.',
          },
          {
            type: 'bullets',
            items: [
              {
                lead: 'Turning instructions into real sound (Audio Rendering):',
                text: 'To turn that digital sheet music into a real stereo recording, the engine must generate 48,000 exact air-pressure measurements every single second for both your left and right ears. For a 3-minute song, that is 8.64 million stereo points computed from real studio recordings of a Yamaha C5 grand piano, shaped by sustain pedals, room acoustics, and mastering safeguards.',
              },
              {
                lead: 'Turning instructions into smooth cinema (Deterministic Video Rendering):',
                text: 'Most web visualizers cheat by screen-recording your live browser window, which drops frames whenever your laptop hiccups and drifts out of sync with the music. Noteloo never screen-records. Instead, it freezes the clock, draws Frame 1 at 0.000 seconds, hands that exact picture to your browser\'s hardware video encoder, steps the clock forward by 1/60th of a second, draws Frame 2, and repeats 10,800 times for a 3-minute 60fps video.',
              },
              {
                lead: 'Marrying picture and sound (Muxing):',
                text: 'Once every video frame and the synchronized stereo audio track are encoded into compressed streams (like H.264 + AAC for MP4, or VP9 + Opus for WebM), Noteloo packages them together into one clean, watermark-free file ready to upload to YouTube, TikTok, or Reels.',
              },
            ],
          },
          {
            type: 'callout',
            tone: 'primary',
            title: 'The Core Challenge of Running in a Browser',
            text: 'Because all of this runs right on your machine with zero cloud rendering fees and zero upload waiting, every millisecond of wasted CPU, GPU, memory, or browser timer overhead shows up directly in how long you wait for your export.',
          },
        ],
      },
      {
        id: 'why-exports-stalled-at-8-and-18-percent',
        title: 'How It Worked Before: Why Exports Hung at 8% and 18%',
        blocks: [
          {
            type: 'paragraph',
            text: 'Previously, clicking Render Video or Convert Audio felt broken right from the first second. Video exports jumped straight to 8% and froze there for one to two minutes before suddenly waking up and saying "Rendering frame 1". Audio exports jumped to around 18% and stalled just as mysteriously. Neither even started at 0%.',
          },
          {
            type: 'paragraph',
            text: 'Two completely separate issues collided to create that frustrating freeze: a visibility blind spot on the surface, and a pile-up of five deep performance bottlenecks underneath.',
          },
          {
            type: 'subheading',
            text: 'The Visibility Blind Spot',
          },
          {
            type: 'paragraph',
            text: 'When you clicked Render Video, the interface waited for a network call to record the export job before showing any progress bar, then ran setup synchronously without letting the browser paint 0%, and immediately landed on 8% ("Synthesizing studio audio track..."). Worse, the video exporter did not listen to sample-loading progress or audio-mixing progress at all — so while hundreds of megabytes of studio piano samples downloaded and thousands of notes mixed silently, the bar had no choice but to sit frozen at 8%.',
          },
          {
            type: 'subheading',
            text: 'The Five Hidden Performance Bottlenecks',
          },
          {
            type: 'steps',
            items: [
              {
                title: 'Thousands of "Ghost" Audio Channels Never Unplugged',
                description:
                  'For every note in your song, the old offline audio renderer built 3 to 6 live browser audio-graph components (attack sample, gain envelope, hammer release, string resonance) and connected them all at once. None were ever disconnected after their note finished, forcing the browser to process thousands of silent "ghost" channels on every single audio block for the entire length of the piece.',
              },
              {
                title: 'An Empty Background Clock Throttled by the Browser',
                description:
                  'The previous offline audio wrapper ticked an unused internal transport clock once per second of song length using regular browser timers. Whenever you switched to another browser tab while waiting, browsers throttled those timers to 1 full second per tick — turning a 2-minute song into 2 full minutes of sitting completely idle before audio rendering even began.',
              },
              {
                title: 'Heavy Main-Thread WAV Decoding & Double Reverb Generation',
                description:
                  'Our studio Salamander piano uses uncompressed 48 kHz 24-bit studio recordings averaging 3.6 MB per file (up to 7.1 MB for deep bass notes). Decoding dozens of these files on the same thread that paints the interface froze the screen, while room reverb spun up two extra nested offline renders just to build a 1.25-second room echo fingerprint.',
              },
              {
                title: 'Secretly Rendering 1080p Videos at 4K on High-DPI Screens',
                description:
                  'Modern Windows laptops (125%–150% display scaling) and Retina displays use a pixel multiplier so interface text looks razor sharp. Previously, the video exporter accidentally inherited that screen multiplier! Asking for a 1080p video on a 200% display caused the 3D engine to render 3840 × 2160 (4K — four times as many pixels!) and force the video encoder to compress four times the pixel data.',
              },
              {
                title: 'Rebuilding the Whole Stage Every Frame While Fighting the Live 3D View',
                description:
                  'If a project had camera or lighting keyframes, the exporter cloned the entire scene settings and rewrote all 176 3D and 2D piano key materials on every single frame — while the live 3D Studio canvas behind the popup continued rendering 60 frames per second, fighting for the exact same graphics card.',
              },
            ],
          },
        ],
      },
      {
        id: 'optimizing-the-audio-pipeline',
        title: 'Rebuilding Audio Rendering: From Minutes to Under a Second',
        blocks: [
          {
            type: 'paragraph',
            text: 'To fix audio rendering without sacrificing a shred of musical realism, we stepped back and asked a simple engineering question: what is the browser actually doing with each piano note, and how much of that work is genuinely musical versus pure plumbing overhead?',
          },
          {
            type: 'subheading',
            text: '1. Replacing 10,000 Audio-Graph Channels With Direct Studio Mixing',
          },
          {
            type: 'paragraph',
            text: 'Imagine a real recording studio with a 10,000-channel mixing board. Even if only 8 keys are ringing at any moment in a piano piece, plugging 10,000 separate microphone channels into the board and leaving every single one switched on for the whole song wastes 99.9% of the console\'s effort summing silence.',
          },
          {
            type: 'paragraph',
            text: 'For our default Salamander 48 kHz 24-bit piano, we replaced that giant web of temporary browser nodes with a direct, sample-accurate stereo mixer. Instead of wiring thousands of permanent nodes across the full timeline, the new mixer walks through your performance note by note and adds each note strictly into the exact 1-to-3-second slice of stereo audio where it is actually heard. It reads directly from our decoded studio sample cache in memory — eliminating hundreds of megabytes of duplicate buffer copies — and pauses briefly every ~18 milliseconds to keep the interface alive and immediately responsive to Cancel.',
          },
          {
            type: 'subheading',
            text: '2. Single-Source Hardware Reverb & Instant Cached Room Fingerprints',
          },
          {
            type: 'paragraph',
            text: 'Acoustic reverb works through a mathematical operation called convolution: blending your dry piano sound with an "impulse response" — the acoustic fingerprint of how sound decays inside a room. Previously, Noteloo launched two nested offline audio renders just to generate that 1.25-second fingerprint every time you clicked Export, and ran the convolution node even if you turned Stage Reverb down to 0%.',
          },
          {
            type: 'paragraph',
            text: 'Now, Noteloo computes that exact stereo room fingerprint directly in under 2 milliseconds and caches it in memory. If your Stage Reverb slider is set to 0%, reverb is bypassed completely at zero cost. When reverb is active, we feed the finished stereo dry mix through a single native hardware-accelerated convolution pass — just two audio nodes total instead of ten thousand — finishing a full multi-minute track in a fraction of a second.',
          },
          {
            type: 'subheading',
            text: '3. Windowed Cleanup for Every Other Piano & Synth Preset',
          },
          {
            type: 'paragraph',
            text: 'Noteloo also includes Reference Grand, Rich Grand, Concert Grand, Soft Felt, Electric Rhodes, and Aurora Synth. For all of those presets, we eliminated the unused internal transport clock (completely eradicating background-tab stalls) and switched to windowed scheduling: the renderer schedules notes in compact 6-to-10-second windows, pauses briefly at each window boundary to disconnect every finished voice from the audio graph, reports exact playback-second progress, checks for cancellation, and resumes. The active audio graph stays lean from start to finish.',
          },
          {
            type: 'subheading',
            text: '4. Parallel Off-Thread Sample Decoding & Smart Browser Caching',
          },
          {
            type: 'paragraph',
            text: 'On your first export with a newly loaded piece, Noteloo still needs to fetch any Salamander 24-bit studio recordings not yet in memory. To make that dramatically smoother and faster, we upgraded four pieces at once:',
          },
          {
            type: 'bullets',
            items: [
              {
                lead: 'Multi-core background decoding:',
                text: 'Large 24-bit studio WAV files are handed off with zero-copy transfers to a pool of parallel background worker threads across your CPU cores, decoding audio without ever freezing a single UI animation.',
              },
              {
                lead: 'Skipping inaudible release files:',
                text: 'Very short staccato notes or heavily decayed holds fall below the audibility threshold for string-resonance layers. The loader now applies the exact same audibility rule upfront so it never wastes bandwidth downloading release recordings that would never play.',
              },
              {
                lead: 'Immutable HTTP caching:',
                text: 'Studio piano sample files are now served with long-lived immutable cache headers so repeat sessions pull recordings straight from your browser\'s fast local disk cache instead of re-downloading.',
              },
              {
                lead: 'Export priority over background preloading:',
                text: 'Startup background preloading now uses gentler concurrency so clicking Export immediately gets full download priority.',
              },
            ],
          },
          {
            type: 'subheading',
            text: '5. Direct High-Speed WAV Packaging & Parallel Format Encoding',
          },
          {
            type: 'paragraph',
            text: 'When exporting uncompressed WAV (16-bit PCM, 24-bit Studio PCM, or 32-bit Float), routing raw audio through a general-purpose packetized media encoder added unnecessary slicing overhead. Noteloo now writes standard RIFF WAVE files with full metadata tags directly from the rendered stereo channels — completing in milliseconds instead of seconds. For FLAC, MP3, M4A, AAC, and OGG Opus, all selected formats encode in parallel while reusing memory buffers and reporting live per-chunk percentages.',
          },
        ],
      },
      {
        id: 'optimizing-the-video-pipeline',
        title: 'Rebuilding Video Rendering: Exact Pixels, Zero Wasted GPU Work',
        blocks: [
          {
            type: 'paragraph',
            text: 'Once audio rendering dropped from over a minute to under a second, the spotlight moved squarely onto video frame rendering and compression. Even a modest 2-minute 60fps video contains 7,200 full 3D frames — meaning any tiny inefficiency per frame multiplies 7,200 times.',
          },
          {
            type: 'steps',
            items: [
              {
                title: 'Locking Exact 1× Target Resolution (Up to 4× Less GPU & Encoder Load)',
                description:
                  'Export surfaces are now locked strictly to a 1× pixel ratio matching your chosen preset — 1920 × 1080 for 1080p, 2560 × 1440 for 1440p, 3840 × 2160 for 4K — regardless of whether your monitor is set to 125%, 150%, or 200% scaling. On a 200% Retina or HiDPI laptop, this single fix cuts both graphics shading and video compression work by 75%.',
              },
              {
                title: 'Pausing the Live 3D Studio Viewport During Export',
                description:
                  'Your graphics card no longer splits its attention between rendering the background Studio editor at 60fps and rendering your exported video. The instant you click Render Video, Noteloo pauses the live background viewport (and any active preview playback) so 100% of your GPU and main thread are dedicated to finishing your export.',
              },
              {
                title: 'Pre-Compiled Keyframes & Lightweight Frame Updates',
                description:
                  'Instead of re-sorting keyframes and cloning the full Studio configuration on every frame, Noteloo now compiles and sorts all camera, lighting, and 2D backdrop keyframes once before Frame 0. During the frame loop, it updates only the exact animated values in place — eliminating thousands of redundant material writes and garbage-collection pauses.',
              },
              {
                title: 'Background-Tab-Proof Pacing & Industry-Standard 2-Second Keyframes',
                description:
                  'Previously, yielding with a standard browser timer every 4 frames added 4ms delays in the foreground and catastrophic 1,000ms delays if you switched tabs. Now, the loop updates the progress UI smoothly on a ~12 Hz wall-clock rhythm using instant message-channel yields that keep full speed even if you minimize or switch tabs. We also switched video compression from 1-second to standard 2-second keyframe spacing and close video/audio tracks immediately once fed so memory is reclaimed early.',
              },
            ],
          },
        ],
      },
      {
        id: 'before-vs-after-comparison',
        title: 'Before vs. After: The Complete Pipeline Side by Side',
        blocks: [
          {
            type: 'paragraph',
            text: 'Here is how every part of the export experience changed from the old architecture to the optimized pipeline:',
          },
          {
            type: 'comparison',
            columns: ['Pipeline Stage', 'Before Optimization', 'After Optimization'],
            rows: [
              [
                'Export startup',
                'Blocked on network job creation, skipped 0%, froze at 8% (video) or ~18% (audio).',
                'Paints 0% immediately on click; remote job tracking runs asynchronously in parallel.',
              ],
              [
                'Salamander audio mixing',
                '6,000–18,000 live Web Audio nodes left connected across the entire song duration.',
                'Direct stereo sample mixer processing each note only over its active duration (~50×–150× faster).',
              ],
              [
                'Room reverb setup',
                'Generated twice per export via nested offline audio contexts, even at 0% wet.',
                'Deterministic room IR cached in < 2 ms; bypassed at 0% wet; single hardware convolution pass when active.',
              ],
              [
                '24-bit WAV decoding',
                'Decoded synchronously on the main UI thread, freezing progress animations.',
                'Decoded in parallel across CPU cores via zero-copy background workers + immutable browser cache.',
              ],
              [
                'WAV audio export',
                'Sliced through packetized encoder loop (~1–2 seconds for a full track).',
                'Direct RIFF WAVE binary builder with INFO tags (typically 10–60 milliseconds).',
              ],
              [
                'Video export resolution',
                'Multiplied by monitor scaling (up to 4K pixels rendered for a 1080p export).',
                'Locked strictly to 1× exact requested pixel dimensions (up to 4× fewer pixels on HiDPI screens).',
              ],
              [
                'Background tab & GPU focus',
                'Throttled by browser timers while competing with the live 60fps Studio viewport.',
                'Non-throttled cooperative yields + live 3D Studio viewport automatically paused during export.',
              ],
            ],
          },
        ],
      },
      {
        id: 'is-the-output-quality-identical',
        title: 'The Big Question: Is Output Audio & Video Quality Identical?',
        blocks: [
          {
            type: 'paragraph',
            text: 'Whenever something suddenly becomes dramatically faster, every careful musician and creator rightly asks: "Did you cut corners? Does my piano still sound as rich, and is my video still as sharp?" The short answer is no corners were cut — audio fidelity is mathematically preserved, and exported video sharpness is actually cleaner and truer to your chosen resolution.',
          },
          {
            type: 'subheading',
            text: 'Audio Fidelity: Zero Compromise on Tone or Dynamics',
          },
          {
            type: 'bullets',
            items: [
              {
                lead: 'Exact same 48 kHz 24-bit Yamaha C5 studio recordings:',
                text: 'Noteloo uses the exact same uncompressed Salamander recordings and multi-velocity layers — nothing is downgraded to lower bitrates or lower sample rates.',
              },
              {
                lead: 'Faithful acoustic physics and gain staging:',
                text: 'The direct mixer replicates every single acoustic detail of the live Salamander engine: the exact velocity curve, gentle chord polyphony headroom so dense 10-note chords never clip or pump, bass low-mid clarity shaping, treble mechanical keybed-thud filtering, the natural two-stage felt-damper release envelope, hammer-release noises, sympathetic string-resonance layers, MIDI CC 64/66/67 pedal sustain, CC 7/11 track volume automation, stereo panning, Low/High EQ shelves, parallel damped room reverb, and our transparent anti-clipping peak guard.',
              },
              {
                lead: 'Bit-exact lossless exports:',
                text: 'Exporting FLAC or WAV produces genuine uncompressed or bit-exact lossless 16-bit, 24-bit, or 32-bit Float masters, verified by round-trip sample tests.',
              },
            ],
          },
          {
            type: 'subheading',
            text: 'Video Fidelity: Exact Pixels & Smarter Compression',
          },
          {
            type: 'bullets',
            items: [
              {
                lead: 'True 1:1 target pixels without scaling blur:',
                text: 'Previously, rendering a 1080p export at 1.25× or 1.5× display scaling produced odd oversized frames that video players had to resize back down. Rendering at exact 1920 × 1080 (or exact 2560 × 1440 / 3840 × 2160) keeps falling note borders, piano keys, and shaders razor crisp at native resolution.',
              },
              {
                lead: 'Identical deterministic visuals:',
                text: 'Every shader, shadow setting, lighting rig, particle trajectory, and camera keyframe evaluates at the exact same mathematical frame timestamp as before — only the redundant background cloning and dead GPU contention were removed.',
              },
              {
                lead: 'Cleaner bitrate efficiency:',
                text: 'Moving from 1-second to industry-standard 2-second keyframe spacing lets H.264 and VP9 allocate more of your chosen bitrate to smooth motion and crisp glowing edges instead of repeating full keyframes twice as often.',
              },
            ],
          },
          {
            type: 'callout',
            tone: 'success',
            title: 'Speed Through Eliminating Waste, Not Cutting Quality',
            text: 'Every speedup came from removing invisible wasted work — silent audio channels, throttled empty clocks, duplicate buffer copies, redundant reverb builds, oversized HiDPI pixel buffers, and a competing background canvas — while keeping the musical DSP and visual shaders 100% intact.',
          },
        ],
      },
      {
        id: 'transparent-progress-and-honest-etas',
        title: 'Total Clarity: Live Stage Breakdown & Honest Estimated Timings',
        blocks: [
          {
            type: 'paragraph',
            text: 'Speed feels even better when you can actually see what is happening. Both Video Export and MIDI-to-Audio Export now run through a shared multi-stage progress tracker that starts strictly at 0% and reports every step clearly in plain language — from initializing the renderer and loading cached or remote piano samples (including megabytes downloaded), through mixing notes, applying reverb, encoding video frames with live FPS speed, muxing audio, and finalizing the file.',
          },
          {
            type: 'paragraph',
            text: 'We also made a deliberate decision about estimated remaining time (ETA): never fake it. Sample download speed cannot accurately predict how fast your graphics card will encode 4K H.264 video. So during unpredictable startup phases, Noteloo cleanly shows your live elapsed clock instead of throwing out a wild guess. Once inside a linear throughput phase — after measuring real progress over a short warmup — it displays a smoothed, genuinely accurate time estimate. And when your export finishes, a collapsible Timing Breakdown lets both creators and developers inspect the exact milliseconds and percentage share of every stage.',
          },
        ],
      },
    ],
  },
  {
    slug: 'inside-noteloos-48khz-salamander-grand-piano-engine',
    title: 'Inside Noteloo\'s 48 kHz 24-Bit Piano Engine: Turning MIDI Notes Into Concert Realism',
    description:
      'How Noteloo transforms simple key-press timestamps into expressive Yamaha C5 grand piano performances with velocity layers, acoustic damper physics, pedal resonance, and zero clipping.',
    date: 'December 12, 2026',
    readingTime: '8 min read',
    tags: ['Audio Engine', 'Piano Acoustics', 'Architecture'],
    coverImage: '/blog/salamander-piano-cover.jpg',
    coverAlt: 'Macro studio photograph of grand piano hammers and resonating copper strings with violet and cyan light ripples',
    author: {
      name: 'Noteloo Engineering',
      role: 'Audio & Graphics Team',
      initials: 'NE',
    },
    sections: [
      {
        id: 'beyond-beep-and-synth-pianos',
        title: 'Why Most Browser Pianos Sound Thin or Harsh',
        blocks: [
          {
            type: 'paragraph',
            text: 'If you have ever played a MIDI file through a basic web synthesizer, you know the sound immediately: flat volume, robotic cutoffs the instant a key lifts, muddy bass chords that distort your headphones, and shrill upper treble keys that pierce your ears.',
          },
          {
            type: 'paragraph',
            text: 'A real acoustic grand piano behaves nothing like a simple electronic keyboard. Hitting a key softly does not just make the sound quieter — the felt hammer compresses differently against the steel strings, producing a warmer, mellower harmonic spectrum than a forceful fortissimo strike. Lifting your finger drops a wool felt damper onto the vibrating string, silencing the direct buzz quickly while leaving the wooden soundboard humming softly afterward.',
          },
        ],
      },
      {
        id: 'multi-velocity-salamander-recordings',
        title: 'Real 48 kHz 24-Bit Yamaha C5 Recordings Across Dynamics',
        blocks: [
          {
            type: 'paragraph',
            text: 'At the heart of Noteloo\'s default Salamander instrument is a library of 48 kHz 24-bit stereo recordings captured from a real Yamaha C5 grand piano. Rather than stretching one single recording across all 88 keys, Noteloo maps recordings every minor third up the entire keyboard across multiple strike-strength layers — from delicate pianissimo whispers to commanding fortissimo strikes.',
          },
          {
            type: 'paragraph',
            text: 'To keep browser memory and loading practical on dense classical pieces without flattening dynamics, Noteloo inspects the exact notes in your song and loads only the keys and dynamic tiers your performance actually uses, smoothly balancing loudness whenever neighboring velocity layers meet.',
          },
        ],
      },
      {
        id: 'the-hidden-layers-that-make-it-feel-alive',
        title: 'The Mechanical & Acoustic Details You Feel Even When You Don\'t Notice Them',
        blocks: [
          {
            type: 'bullets',
            items: [
              {
                lead: 'Two-stage felt damper release:',
                text: 'When you release a key, Noteloo does not cut the note abruptly or fade it out in a flat straight line. First, a brisk initial damping drop models the felt landing on the string so fast passages stay articulate; then a gentle secondary decay lets the body resonance fade naturally into the room. Top treble keys (above F#6) have no dampers on a real grand piano, so Noteloo lets them shimmer naturally.',
              },
              {
                lead: 'Hammer-release & string-resonance layers:',
                text: 'When keys lift on a real piano, tiny mechanical hammer noises and subtle resonant overtones briefly bloom. Noteloo layers genuine recorded hammer-release and harmonic-resonance samples scaled by how long each key was held.',
              },
              {
                lead: 'Full MIDI pedal & expression support:',
                text: 'Beyond standard on/off sustain (CC 64), Noteloo honors half-pedaling, sostenuto (CC 66), soft una corda pedal (CC 67) which gently warms the tone and softens the strike, stereo panning (CC 10), and per-track volume and expression automation (CC 7 and CC 11). If a MIDI file has no pedal data recorded at all, Auto Sustain intelligently adds musical hold while still cleanly preventing repeated notes from muddying together.',
              },
            ],
          },
        ],
      },
      {
        id: 'clean-chords-and-transparent-headroom',
        title: 'Keeping Massive 10-Note Chords Crystal Clear Without Clipping',
        blocks: [
          {
            type: 'paragraph',
            text: 'One of the trickiest challenges in digital piano design is dynamic headroom. A solo quiet note needs enough presence to feel intimate, yet when a pianist slams a ten-note romantic chord with the sustain pedal held down, summing ten loud stereo recordings together easily exceeds digital maximum volume — causing ugly crackling distortion.',
          },
          {
            type: 'paragraph',
            text: 'Instead of squashing the whole performance with heavy radio-style compression (which ruins classical piano dynamics), Noteloo combines gentle register shaping (trimming sub-bass mud and upper-treble keybed thud), smooth polyphonic headroom scaling when more than five notes ring simultaneously, and a transparent peak guard that stays completely 1-to-1 untouched throughout normal playing and only curves softly right below digital full scale.',
          },
          {
            type: 'callout',
            tone: 'secondary',
            title: 'Seven Distinct Instruments Ready Out of the Box',
            text: 'Alongside Salamander, Noteloo includes Reference Grand (studio natural with sympathetic resonance), Rich Grand (deep warm low-end), Concert Grand (bright and articulate), Soft Felt, Electric Rhodes, and Aurora Synth — all available both in real-time playback and lossless offline export.',
          },
        ],
      },
    ],
  },
  {
    slug: 'honest-progress-bars-and-accurate-export-etas',
    title: 'Honest Progress Bars & Accurate ETAs: Designing Export Telemetry Users Can Trust',
    description:
      'Why media export progress bars commonly freeze or lie about remaining time, and how weighted multi-stage pipelines plus warmed-up throughput estimation solve it cleanly.',
    date: 'December 14, 2026',
    readingTime: '7 min read',
    tags: ['UX & Telemetry', 'Performance', 'Architecture'],
    coverImage: '/blog/export-telemetry-cover.jpg',
    coverAlt: 'Minimalist dark glassmorphic timeline bars and stepped stage nodes in violet and cyan over an obsidian grid',
    author: {
      name: 'Noteloo Engineering',
      role: 'Audio & Graphics Team',
      initials: 'NE',
    },
    sections: [
      {
        id: 'why-progress-bars-lose-trust',
        title: 'Why Most Export Progress Bars Feel Broken',
        blocks: [
          {
            type: 'paragraph',
            text: 'Everyone has stared at a progress bar stuck at 9% for two minutes wondering whether the app crashed, or watched an "Estimated time remaining" counter swing wildly from 4 seconds to 18 minutes and back down to 12 seconds. That happens for two simple reasons: hiding multi-step work behind one opaque bar, and extrapolating completely unrelated tasks from one another.',
          },
          {
            type: 'paragraph',
            text: 'Exporting a music video is not one uniform job. Downloading piano samples depends on your internet connection or browser cache. Mixing audio depends on your CPU. Drawing 3D piano frames depends on your graphics card. Packaging an MP4 index depends on memory bandwidth. Dividing "total remaining percent" by how fast the first 5% went assumes your internet speed predicts your graphics card speed — which is almost never true.',
          },
        ],
      },
      {
        id: 'weighted-stages-and-strict-zero-start',
        title: 'Rule 1: Always Start at 0% and Show Every Stage Openly',
        blocks: [
          {
            type: 'paragraph',
            text: 'Before Noteloo runs a single heavy operation, it explicitly paints 0% on screen and hands control back to the browser for one display frame so you get instant visual confirmation the moment you click Export.',
          },
          {
            type: 'paragraph',
            text: 'From there, the pipeline breaks the entire export into clear, plain-language stages — initializing the renderer, loading piano samples, mixing audio, configuring encoders, rendering frames, muxing audio, and finalizing the file. If a stage does not apply (for example, you turned off audio or picked a synth preset without sample banks), its weight is automatically redistributed across the active stages so the progress bar smoothly spans the full 0% to 100% range without awkward jumps.',
          },
        ],
      },
      {
        id: 'how-honest-eta-estimation-works',
        title: 'Rule 2: Measure Real Speed First — Or Stay Quiet',
        blocks: [
          {
            type: 'paragraph',
            text: 'Our golden rule for estimated timings is simple: an honest blank is infinitely better than a wildly wrong guess. Instead of predicting total export duration from the first 100 milliseconds of setup, Noteloo enforces a strict measurement warmup inside each linear work stage:',
          },
          {
            type: 'steps',
            items: [
              {
                title: 'Warmup Gate Before Showing Any Estimate',
                description:
                  'No time estimate appears until a stage has been running for nearly a full second and completed enough real units (such as at least 12 video frames or several audio samples). Until then, you see a crisp live elapsed clock ticking every quarter-second.',
              },
              {
                title: 'Blended Recent + Overall Throughput',
                description:
                  'Once warmed up, Noteloo blends your overall average pace with a smoothed recent moving average. That prevents single busy frames (like a sudden burst of 500 particles) from making the timer jump erratically while still adapting smoothly if a song genuinely gets denser.',
              },
              {
                title: 'Clear Step Scope vs. Overall Scope',
                description:
                  'During early steps like downloading studio samples, the timer clearly labels itself as a step estimate ("This step: ~8s left") rather than pretending to guess your graphics card speed later. Once inside the dominant final stage (video frame rendering or multi-format audio encoding), it upgrades to an accurate overall remaining-time estimate.',
              },
            ],
          },
        ],
      },
      {
        id: 'built-for-both-creators-and-developers',
        title: 'Helping Both Creators and Developers See Where Time Goes',
        blocks: [
          {
            type: 'paragraph',
            text: 'Right inside the live progress card, every stage displays its own live ticking duration and plain-English status — such as how many samples came from cache versus downloaded, how many notes have mixed, or how many frames per second your GPU is achieving relative to real time.',
          },
          {
            type: 'paragraph',
            text: 'After the export finishes, a compact collapsible Timing Breakdown stays available right below your download card (and logs a neat summary table to browser DevTools), showing each stage\'s exact duration, visual percentage bar, and key metrics. Creators get peace of mind, and developers immediately spot any future bottleneck in seconds.',
          },
        ],
      },
    ],
  },
];

export function getBlogPostBySlug(slug: string): BlogPost | undefined {
  return BLOG_POSTS.find((p) => p.slug === slug);
}

export function getAllBlogTagsWithCounts(): Array<{ tag: string; count: number }> {
  const counts = new Map<string, number>();
  for (const post of BLOG_POSTS) {
    for (const tag of post.tags) {
      counts.set(tag, (counts.get(tag) ?? 0) + 1);
    }
  }
  return Array.from(counts.entries())
    .map(([tag, count]) => ({ tag, count }))
    .sort((a, b) => a.tag.localeCompare(b.tag));
}
