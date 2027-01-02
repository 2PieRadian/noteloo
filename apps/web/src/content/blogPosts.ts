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
    title: 'How Noteloo Exports Fast Piano Videos and Audio Right in Your Browser',
    description:
      'A simple guide to what happens when you click Export, why exports used to feel stuck, and how we made both audio and video rendering much faster without losing quality.',
    date: 'December 15, 2026',
    readingTime: '6 min read',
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
        title: '1. What Actually Happens When You Click Export?',
        blocks: [
          {
            type: 'paragraph',
            text: 'Noteloo does all of its audio and video work directly on your computer inside your browser tab. Your files are not uploaded to a remote rendering server, and there are no cloud queues or watermarks.',
          },
          {
            type: 'paragraph',
            text: 'It all starts with your MIDI file. A MIDI file does not contain recorded audio — it is digital sheet music. It simply lists which piano key was pressed, when it was pressed, how hard it was played, and when the pedals moved.',
          },
          {
            type: 'bullets',
            items: [
              {
                lead: 'Step 1 — Building the audio:',
                text: 'Noteloo reads every note and pedal event in your MIDI file and turns them into a stereo audio track using real studio piano recordings (or your chosen synth preset) at 48 kHz.',
              },
              {
                lead: 'Step 2 — Drawing every video frame:',
                text: 'Noteloo never screen-records your browser window, because screen recording drops frames whenever your computer gets busy. Instead, it steps through the song one exact frame at a time — drawing Frame 1, saving it to the video encoder, stepping forward by 1/60th of a second (for 60fps), drawing Frame 2, and repeating until the end.',
              },
              {
                lead: 'Step 3 — Packaging the final file:',
                text: 'Finally, Noteloo combines your video frames and synchronized audio into a single MP4 (H.264 + AAC) or WebM (VP9 + Opus) file ready to download and share.',
              },
            ],
          },
          {
            type: 'callout',
            tone: 'primary',
            title: 'Why Speed Matters Here',
            text: 'Because your browser is doing the work of both a recording studio and a video editor locally, any wasted CPU or graphics work shows up immediately as extra waiting time.',
          },
        ],
      },
      {
        id: 'why-exports-stalled-at-8-and-18-percent',
        title: '2. Why Exports Used to Feel Stuck',
        blocks: [
          {
            type: 'paragraph',
            text: 'Before our recent rebuild, exports often appeared frozen near the beginning — sitting on one early percentage with no hint of what was happening. Two separate problems caused this: the progress bar hid early work, and the engine was doing far more work than necessary behind the scenes.',
          },
          {
            type: 'steps',
            items: [
              {
                title: 'Silent Audio Channels Stayed Active Forever',
                description:
                  'In the old offline audio renderer, every note created several browser audio nodes that stayed connected for the entire song even after the note went silent. On long pieces with thousands of notes, the browser spent most of its time processing silence.',
              },
              {
                title: 'Browser Tab Throttling Slowed Everything Down',
                description:
                  'Regular browser timers slow way down when you switch to another tab. Because the old export loop relied on those timers, switching tabs while waiting could make an export crawl.',
              },
              {
                title: 'Heavy Audio Decoding Blocked the Screen',
                description:
                  'Uncompressed 48 kHz 24-bit studio piano WAV files are large. Decoding them on the same main thread that draws buttons and progress bars made the page stutter while loading.',
              },
              {
                title: 'High-DPI Screens Rendered Too Many Pixels',
                description:
                  'Laptops with 125%, 150%, or 200% display scaling make text look sharper, but the old video exporter accidentally multiplied export resolution by that screen scale. A 1080p export on a 200% screen ended up rendering 4K pixels — four times the work.',
              },
              {
                title: 'The Live Studio Kept Running in the Background',
                description:
                  'While your export was running, the live 3D piano viewport behind the export window kept drawing at 60fps, competing for the exact same graphics card.',
              },
            ],
          },
        ],
      },
      {
        id: 'optimizing-the-audio-pipeline',
        title: '3. How We Made Audio Rendering Much Faster',
        blocks: [
          {
            type: 'paragraph',
            text: 'To speed up audio without changing how your piano sounds, we removed wasted work at every step of the audio pipeline:',
          },
          {
            type: 'bullets',
            items: [
              {
                lead: 'Direct stereo mixing for Salamander:',
                text: 'Instead of keeping thousands of Web Audio nodes wired up for the whole song, our default Salamander piano now mixes each note directly into the exact time slice where it actually plays, reading straight from cached decoded audio in memory.',
              },
              {
                lead: 'Cached room reverb (and zero work at 0%):',
                text: 'Room reverb uses a small stereo room sound profile that is now generated once and cached in memory. If you set Stage Reverb to 0%, reverb is skipped completely. When it is on, it runs once across the finished dry mix instead of per note.',
              },
              {
                lead: 'Background multi-core sample decoding:',
                text: 'Large 24-bit WAV piano files are decoded on background worker threads across your CPU cores so the interface stays smooth. The loader also skips downloading release layers that would be too quiet to hear.',
              },
              {
                lead: 'Faster WAV and parallel multi-format export:',
                text: 'Uncompressed WAV files (16-bit, 24-bit, or 32-bit Float) are now written directly as standard RIFF WAVE files. When you export multiple formats at once (FLAC, WAV, MP3, M4A, AAC, OGG), Noteloo encodes them in parallel.',
              },
            ],
          },
        ],
      },
      {
        id: 'optimizing-the-video-pipeline',
        title: '4. How We Made Video Rendering Much Faster',
        blocks: [
          {
            type: 'paragraph',
            text: 'A 3-minute 60fps video contains 10,800 individual frames, so even a small saving per frame adds up quickly.',
          },
          {
            type: 'steps',
            items: [
              {
                title: 'Locked Exact 1× Export Resolution',
                description:
                  'Exports are now locked to the exact pixel size you choose — 720p, 1080p (1920 × 1080), 1440p (2560 × 1440), or 4K (3840 × 2160) — regardless of your monitor scaling.',
              },
              {
                title: 'Paused Live Viewport During Export',
                description:
                  'As soon as you start rendering, Noteloo pauses the live Studio canvas behind the modal so your graphics card can focus 100% on your export.',
              },
              {
                title: 'Pre-Compiled Camera & Lighting Keyframes',
                description:
                  'Instead of sorting keyframes and copying the full scene config on every frame, Noteloo compiles all keyframes once before Frame 1 and updates only the changing values each frame.',
              },
              {
                title: 'Tab-Friendly Pacing & 2-Second Video Keyframes',
                description:
                  'The export loop uses non-throttled browser yields so it keeps moving even if you switch tabs, and uses standard 2-second video keyframe spacing for cleaner compression.',
              },
            ],
          },
        ],
      },
      {
        id: 'before-vs-after-comparison',
        title: '5. Before vs. After at a Glance',
        blocks: [
          {
            type: 'comparison',
            columns: ['Step', 'Before', 'Now'],
            rows: [
              [
                'Starting an export',
                'Delayed showing progress and jumped past 0%.',
                'Shows 0% right away and lists every active stage live.',
              ],
              [
                'Salamander audio mix',
                'Thousands of audio nodes stayed connected for the full song.',
                'Direct stereo mixer processes each note only while it plays.',
              ],
              [
                'Room reverb',
                'Rebuilt the room profile on each export, even when turned off.',
                'Cached in memory and skipped completely when set to 0%.',
              ],
              [
                'Piano sample decoding',
                'Decoded on the main UI thread, causing screen stutters.',
                'Decoded on background worker threads with browser caching.',
              ],
              [
                'Video resolution',
                'Multiplied by monitor scaling (rendering oversized frames on HiDPI screens).',
                'Strictly locked to 1× exact target pixels.',
              ],
              [
                'GPU & tab behavior',
                'Competed with the live 60fps Studio view and slowed in background tabs.',
                'Pauses live Studio during export and avoids background timer throttling.',
              ],
            ],
          },
        ],
      },
      {
        id: 'is-the-output-quality-identical',
        title: '6. Does It Still Look and Sound Just as Good?',
        blocks: [
          {
            type: 'paragraph',
            text: 'Yes. We sped things up by removing wasted work, not by lowering quality.',
          },
          {
            type: 'bullets',
            items: [
              {
                lead: 'Same studio piano sound:',
                text: 'Noteloo still uses the exact same 48 kHz 24-bit Yamaha C5 Salamander recordings, pedal physics, release layers, room reverb, and anti-clipping protection.',
              },
              {
                lead: 'Crisp native video:',
                text: 'Rendering at exact 1× target pixels avoids awkward downscaling blur on high-DPI laptops, while every shader, light, particle, and keyframe renders at the exact same timestamp.',
              },
              {
                lead: 'Clear, honest progress:',
                text: 'Both Video Export and MIDI-to-Audio now start cleanly at 0%, show every stage in plain language, and include a Timing Breakdown when finished.',
              },
            ],
          },
          {
            type: 'callout',
            tone: 'success',
            title: 'The Bottom Line',
            text: 'Faster exports come from cutting invisible waste — silent channels, extra pixel scaling, main-thread decoding, and background canvas contention — while keeping every note and pixel faithful to your project.',
          },
        ],
      },
    ],
  },
  {
    slug: 'inside-noteloos-48khz-salamander-grand-piano-engine',
    title: 'How Noteloo Turns MIDI Notes Into Realistic Grand Piano Sound',
    description:
      'A plain-English look at how Noteloo\'s 48 kHz 24-bit Salamander piano engine uses real Yamaha C5 recordings, pedals, and clean headroom to sound like an acoustic grand.',
    date: 'December 12, 2026',
    readingTime: '4 min read',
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
        title: 'Why Basic Browser Pianos Sound Robotic',
        blocks: [
          {
            type: 'paragraph',
            text: 'Many web MIDI players use simple synthesized tones. Every note sounds flat, stops abruptly when a key lifts, and distorts when you play big chords.',
          },
          {
            type: 'paragraph',
            text: 'A real acoustic grand piano is much richer. Pressing a key gently produces a warm, mellow tone, while pressing hard creates a bright, bold attack. Letting go drops a felt damper onto the string so the note fades naturally instead of cutting off like a switch.',
          },
        ],
      },
      {
        id: 'multi-velocity-salamander-recordings',
        title: 'Built From Real Yamaha C5 Studio Recordings',
        blocks: [
          {
            type: 'paragraph',
            text: 'Noteloo\'s default Salamander instrument uses real 48 kHz 24-bit stereo recordings of a Yamaha C5 grand piano. Recordings are sampled every three semitones across all 88 keys and across multiple strike strengths — from very soft playing to full-power chords.',
          },
          {
            type: 'paragraph',
            text: 'When you load a MIDI file, Noteloo inspects which notes and loudness levels your piece actually uses and loads only what is needed. That keeps memory usage practical without sacrificing expressive dynamics.',
          },
        ],
      },
      {
        id: 'the-hidden-layers-that-make-it-feel-alive',
        title: 'Small Real-World Details That Make a Big Difference',
        blocks: [
          {
            type: 'bullets',
            items: [
              {
                lead: 'Natural key release:',
                text: 'When a key lifts, the note damps quickly at first and then lets the wooden body resonance fade softly. Just like a real grand piano, the highest treble keys (F6 and above) have no dampers and ring out naturally.',
              },
              {
                lead: 'Mechanical & string resonance layers:',
                text: 'Subtle recorded hammer-release sounds and string overtones play when keys lift, scaled by how long each note was held.',
              },
              {
                lead: 'Full piano pedal support:',
                text: 'Noteloo supports Sustain (CC 64, including half-pedaling), Sostenuto (CC 66), and Soft pedal (CC 67), along with track volume (CC 7), expression (CC 11), and stereo pan (CC 10). If your MIDI has no pedal events at all, Auto Sustain adds natural hold without letting repeated notes blur together.',
              },
            ],
          },
        ],
      },
      {
        id: 'clean-chords-and-transparent-headroom',
        title: 'Big Chords Without Crackling or Distortion',
        blocks: [
          {
            type: 'paragraph',
            text: 'Playing a soft single note should feel clear, while holding down a loud ten-note chord with the sustain pedal should never crackle or clip.',
          },
          {
            type: 'paragraph',
            text: 'To keep loud passages clean without squashing quiet ones, Noteloo gently trims mud in the low bass and mechanical thud in the high treble, eases voice headroom smoothly when more than 5 notes ring at the same time, and finishes with a transparent peak guard that leaves normal playing untouched while softly catching sudden volume spikes.',
          },
          {
            type: 'callout',
            tone: 'secondary',
            title: '7 Built-In Instruments',
            text: 'Alongside Salamander, you can switch anytime between Reference Grand Piano, Rich Grand Piano, Concert Grand Piano, Soft Felt Piano, Electric Rhodes, and Aurora Synth — in live playback, Practice, Live MIDI, and audio/video export.',
          },
        ],
      },
    ],
  },
  {
    slug: 'honest-progress-bars-and-accurate-export-etas',
    title: 'How Noteloo Builds Honest Export Progress Bars and Time Estimates',
    description:
      'Why progress bars in media apps often freeze or guess wildly, and how Noteloo tracks every export stage openly from 0% to 100%.',
    date: 'December 14, 2026',
    readingTime: '4 min read',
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
        title: 'Why Most Export Progress Bars Feel Untrustworthy',
        blocks: [
          {
            type: 'paragraph',
            text: 'We have all watched a progress bar sit stuck on one number for minutes, or seen a time estimate jump from 5 seconds to 10 minutes and back again. That happens when an app hides different kinds of work behind a single bar and guesses total time too early.',
          },
          {
            type: 'paragraph',
            text: 'Exporting a piano video combines completely different tasks: loading samples depends on your network or cache, mixing audio depends on your CPU, and drawing frames depends on your graphics card. Your internet speed cannot predict how fast your graphics card will render video.',
          },
        ],
      },
      {
        id: 'weighted-stages-and-strict-zero-start',
        title: 'Always Start at 0% and Show Every Step',
        blocks: [
          {
            type: 'paragraph',
            text: 'The moment you click Export, Noteloo paints 0% on screen before starting any heavy work so you immediately know the export has begun.',
          },
          {
            type: 'paragraph',
            text: 'Each export is split into clear, named steps — such as initializing the renderer, loading piano samples, mixing audio, setting up encoders, rendering frames, muxing audio, and finalizing the file. If a step is skipped (for example, if you turn off audio or pick a synth with no sample downloads), its share of the bar is automatically redistributed across the remaining steps so the percentage still moves smoothly from 0% to 100%.',
          },
        ],
      },
      {
        id: 'how-honest-eta-estimation-works',
        title: 'Measure Real Speed First — Never Fake an ETA',
        blocks: [
          {
            type: 'paragraph',
            text: 'Our rule for remaining time is simple: it is better to show no estimate yet than to show a wrong one.',
          },
          {
            type: 'steps',
            items: [
              {
                title: 'Short Warmup Before Guessing',
                description:
                  'Noteloo waits until a stage has run for nearly a second and finished enough real work (such as at least 12 video frames or 3+ piano samples) before showing a time estimate. Until then, a live elapsed clock ticks smoothly every 0.25 seconds.',
              },
              {
                title: 'Smoothed Speed Tracking',
                description:
                  'Once warmed up, Noteloo blends your overall average speed with your recent speed so brief busy moments do not make the countdown jump wildly.',
              },
              {
                title: 'Step Estimates vs. Overall Estimates',
                description:
                  'During early steps like loading samples, the timer clearly shows time left for that step only. Once inside the main rendering or final encoding stage, it switches to an overall remaining-time estimate.',
              },
            ],
          },
        ],
      },
      {
        id: 'built-for-both-creators-and-developers',
        title: 'Clear Timing Breakdown When Your Export Finishes',
        blocks: [
          {
            type: 'paragraph',
            text: 'While an export runs, each stage shows live details in plain English — how many piano samples came from cache versus downloaded, how many notes have been mixed, or how many frames per second your computer is rendering.',
          },
          {
            type: 'paragraph',
            text: 'When the export finishes, a collapsible Timing Breakdown lets you see how long every stage took and its share of the total time, making it easy to understand where your export time went.',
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
