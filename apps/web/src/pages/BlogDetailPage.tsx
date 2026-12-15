import React, { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, ArrowRight, BookOpen, Clock, Music2, Sparkles } from 'lucide-react';
import {
  BLOG_POSTS,
  getBlogPostBySlug,
  type BlogBlock,
  type BlogPost,
} from '../content/blogPosts.js';

function renderBlock(block: BlogBlock, index: number): React.JSX.Element {
  switch (block.type) {
    case 'paragraph':
      return (
        <p key={index} className="text-[15.5px] leading-[1.82] text-[#E4E4E7]/85">
          {block.text}
        </p>
      );

    case 'subheading':
      return (
        <h3
          key={index}
          className="pt-3 text-[17px] font-semibold tracking-tight text-[#E4E4E7] sm:text-lg"
        >
          {block.text}
        </h3>
      );

    case 'callout': {
      const toneStyles =
        block.tone === 'success'
          ? 'border-[#22C55E]/35 bg-[#22C55E]/10 text-[#86EFAC]'
          : block.tone === 'secondary'
            ? 'border-[#22D3EE]/35 bg-[#22D3EE]/10 text-[#67E8F9]'
            : 'border-[#8B5CF6]/40 bg-[#8B5CF6]/10 text-[#C4B5FD]';

      const accentBar =
        block.tone === 'success'
          ? 'bg-[#22C55E]'
          : block.tone === 'secondary'
            ? 'bg-[#22D3EE]'
            : 'bg-[#8B5CF6]';

      return (
        <div
          key={index}
          className={`relative overflow-hidden rounded-xl border px-5 py-4 ${toneStyles}`}
        >
          <span
            aria-hidden="true"
            className={`absolute inset-y-0 left-0 w-1 ${accentBar}`}
          />
          <div className="pl-1">
            <p className="text-sm font-semibold tracking-tight text-[#E4E4E7]">{block.title}</p>
            <p className="mt-1.5 text-[14px] leading-relaxed text-[#E4E4E7]/85">{block.text}</p>
          </div>
        </div>
      );
    }

    case 'steps':
      return (
        <ol key={index} className="space-y-3 pt-1">
          {block.items.map((item, stepIdx) => (
            <li
              key={item.title}
              className="flex items-start gap-4 rounded-xl border border-[#292933] bg-[#121216]/75 p-4 transition-colors hover:border-[#8B5CF6]/40"
            >
              <span className="mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-[#8B5CF6]/40 bg-[#8B5CF6]/15 font-mono text-[11px] font-semibold text-[#C4B5FD] select-none">
                {String(stepIdx + 1).padStart(2, '0')}
              </span>
              <div className="min-w-0">
                <h4 className="text-[15px] font-semibold leading-snug text-[#E4E4E7]">
                  {item.title}
                </h4>
                <p className="mt-1.5 text-[14px] leading-relaxed text-[#A1A1AA]">
                  {item.description}
                </p>
              </div>
            </li>
          ))}
        </ol>
      );

    case 'comparison':
      return (
        <div
          key={index}
          className="overflow-hidden rounded-xl border border-[#292933] bg-[#121216]/60"
        >
          <div className="overflow-x-auto">
            <table className="w-full min-w-[540px] border-collapse text-left text-[13.5px]">
              <thead>
                <tr className="border-b border-[#292933] bg-[#121216]">
                  <th className="px-4 py-3 text-xs font-semibold uppercase tracking-wider text-[#A1A1AA]">
                    {block.columns[0]}
                  </th>
                  <th className="border-l border-[#292933] px-4 py-3 text-xs font-semibold uppercase tracking-wider text-[#A1A1AA]">
                    {block.columns[1]}
                  </th>
                  <th className="border-l border-[#292933] bg-[#8B5CF6]/10 px-4 py-3 text-xs font-semibold uppercase tracking-wider text-[#C4B5FD]">
                    {block.columns[2]}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#292933]">
                {block.rows.map((row) => (
                  <tr key={row[0]} className="align-top transition-colors hover:bg-[#1C1C23]/40">
                    <td className="px-4 py-3.5 font-medium text-[#E4E4E7]">{row[0]}</td>
                    <td className="border-l border-[#292933] px-4 py-3.5 leading-relaxed text-[#A1A1AA]">
                      {row[1]}
                    </td>
                    <td className="border-l border-[#292933] bg-[#8B5CF6]/[0.04] px-4 py-3.5 leading-relaxed text-[#E4E4E7]/90">
                      {row[2]}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      );

    case 'bullets':
      return (
        <ul key={index} className="space-y-3 pt-1">
          {block.items.map((item) => (
            <li
              key={item.lead}
              className="flex items-start gap-3 text-[15px] leading-[1.75] text-[#E4E4E7]/85"
            >
              <span
                aria-hidden="true"
                className="mt-2.5 h-1.5 w-1.5 shrink-0 rounded-[2px] bg-[#8B5CF6]"
              />
              <span>
                <strong className="font-semibold text-[#E4E4E7]">{item.lead}</strong>{' '}
                <span className="text-[#A1A1AA]">{item.text}</span>
              </span>
            </li>
          ))}
        </ul>
      );
  }
}

function ArticleContent({ post }: { post: BlogPost }): React.JSX.Element {
  const [activeSectionId, setActiveSectionId] = useState<string>(post.sections[0]?.id ?? '');

  useEffect(() => {
    setActiveSectionId(post.sections[0]?.id ?? '');
    // Scroll container or window back to top when navigating between articles
    const mainEl = document.querySelector('main');
    if (mainEl && mainEl.scrollTop > 0) {
      mainEl.scrollTo({ top: 0, behavior: 'auto' });
    } else {
      window.scrollTo({ top: 0, behavior: 'auto' });
    }
  }, [post.slug, post.sections]);

  useEffect(() => {
    const sectionIds = post.sections.map((section) => section.id);
    const elements = sectionIds
      .map((id) => document.getElementById(id))
      .filter((el): el is HTMLElement => el !== null);

    if (elements.length === 0) return;

    const visibleSet = new Set<string>();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            visibleSet.add(entry.target.id);
          } else {
            visibleSet.delete(entry.target.id);
          }
        }
        // Highlight the earliest section currently visible in the reading window
        const firstVisible = sectionIds.find((id) => visibleSet.has(id));
        if (firstVisible) {
          setActiveSectionId(firstVisible);
        }
      },
      {
        root: null,
        rootMargin: '-12% 0px -65% 0px',
        threshold: 0,
      },
    );

    for (const el of elements) {
      observer.observe(el);
    }

    return () => observer.disconnect();
  }, [post.sections]);

  const { prevPost, nextPost, relatedPosts } = useMemo(() => {
    const idx = BLOG_POSTS.findIndex((p) => p.slug === post.slug);
    return {
      prevPost: idx > 0 ? BLOG_POSTS[idx - 1] : null,
      nextPost: idx >= 0 && idx < BLOG_POSTS.length - 1 ? BLOG_POSTS[idx + 1] : null,
      relatedPosts: BLOG_POSTS.filter((p) => p.slug !== post.slug).slice(0, 2),
    };
  }, [post.slug]);

  const handleTocClick = (id: string): void => {
    setActiveSectionId(id);
    const target = document.getElementById(id);
    if (target) {
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  return (
    <div className="min-h-full bg-[#09090B] text-[#E4E4E7]">
      {/* Magic UI style dotted article hero header */}
      <header className="relative border-b border-[#292933] bg-[#09090B] noteloo-blog-dots">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 bottom-0 h-28 bg-gradient-to-t from-[#09090B] via-[#09090B]/70 to-transparent"
        />
        <div className="relative mx-auto max-w-6xl px-6 pb-9 pt-8 md:pt-10">
          {/* Top navigation & metadata bar */}
          <div className="flex flex-wrap items-center gap-2">
            <Link
              to="/blogs"
              aria-label="Back to all articles"
              className="inline-flex h-7 w-7 items-center justify-center rounded-full border border-[#292933] bg-[#121216] text-[#A1A1AA] transition-colors hover:border-[#8B5CF6] hover:bg-[#8B5CF6]/15 hover:text-[#E4E4E7]"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
            </Link>

            {post.tags.map((tag) => (
              <Link
                key={tag}
                to={`/blogs?tag=${encodeURIComponent(tag)}`}
                className="rounded-md border border-[#8B5CF6]/30 bg-[#8B5CF6]/10 px-2.5 py-1 text-[11px] font-medium text-[#C4B5FD] transition-colors hover:border-[#8B5CF6] hover:bg-[#8B5CF6]/20"
              >
                {tag}
              </Link>
            ))}

            <span className="ml-1 text-xs text-[#A1A1AA]">{post.date}</span>
            <span className="text-xs text-[#71717A]">·</span>
            <span className="inline-flex items-center gap-1 text-xs text-[#A1A1AA]">
              <Clock className="h-3 w-3 text-[#8B5CF6]" />
              {post.readingTime}
            </span>
          </div>

          <h1 className="mt-5 max-w-4xl text-3xl font-bold tracking-tight text-[#E4E4E7] sm:text-4xl md:text-[44px] md:leading-[1.12]">
            {post.title}
          </h1>

          <p className="mt-4 max-w-3xl text-sm leading-relaxed text-[#A1A1AA] sm:text-base">
            {post.description}
          </p>
        </div>
      </header>

      {/* Bordered 2-column Magic UI layout flush below header hairline */}
      <div className="mx-auto max-w-6xl px-6 pb-20">
        <div className="grid grid-cols-1 border-x border-b border-[#292933] bg-[#09090B] lg:grid-cols-[minmax(0,1fr)_310px]">
          {/* Left main editorial column */}
          <article className="min-w-0 lg:border-r lg:border-[#292933]">
            {/* Full-bleed 16:9 cover artwork */}
            <div className="relative aspect-[16/9] w-full overflow-hidden border-b border-[#292933] bg-[#121216]">
              <img
                src={post.coverImage}
                alt={post.coverAlt}
                draggable={false}
                className="h-full w-full select-none object-cover"
              />
            </div>

            {/* Compact mobile/tablet TOC */}
            <div className="border-b border-[#292933] bg-[#121216]/50 px-6 py-4 lg:hidden">
              <p className="text-xs font-semibold text-[#E4E4E7]">On this page</p>
              <nav aria-label="Table of contents" className="mt-2.5 flex flex-col gap-1.5">
                {post.sections.map((section) => {
                  const isActive = activeSectionId === section.id;
                  return (
                    <button
                      key={section.id}
                      type="button"
                      onClick={() => handleTocClick(section.id)}
                      className={`text-left text-xs leading-snug transition-colors ${
                        isActive
                          ? 'font-medium text-[#8B5CF6] underline decoration-[#8B5CF6] underline-offset-4'
                          : 'text-[#A1A1AA] hover:text-[#E4E4E7]'
                      }`}
                    >
                      {section.title}
                    </button>
                  );
                })}
              </nav>
            </div>

            {/* Long-form prose body */}
            <div className="space-y-12 px-6 py-8 sm:px-9 sm:py-10">
              {post.sections.map((section) => (
                <section key={section.id} id={section.id} className="scroll-mt-8 space-y-4">
                  <h2 className="border-b border-[#292933]/70 pb-2.5 text-xl font-bold tracking-tight text-[#E4E4E7] sm:text-2xl">
                    {section.title}
                  </h2>
                  <div className="space-y-4">
                    {section.blocks.map((block, blockIdx) => renderBlock(block, blockIdx))}
                  </div>
                </section>
              ))}
            </div>

            {/* Previous / Next article footer */}
            <footer className="border-t border-[#292933] bg-[#121216]/35 px-6 py-6 sm:px-9">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {prevPost ? (
                  <Link
                    to={`/blogs/${prevPost.slug}`}
                    className="group flex flex-col rounded-xl border border-[#292933] bg-[#09090B] p-4 transition-colors hover:border-[#8B5CF6]/60"
                  >
                    <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#A1A1AA]">
                      <ArrowLeft className="h-3 w-3 text-[#8B5CF6]" />
                      Previous article
                    </span>
                    <span className="mt-1.5 text-sm font-semibold leading-snug text-[#E4E4E7] group-hover:text-[#A78BFA]">
                      {prevPost.title}
                    </span>
                  </Link>
                ) : (
                  <Link
                    to="/blogs"
                    className="group flex flex-col justify-center rounded-xl border border-[#292933] bg-[#09090B] p-4 transition-colors hover:border-[#8B5CF6]/60"
                  >
                    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#A1A1AA] group-hover:text-[#E4E4E7]">
                      <ArrowLeft className="h-3.5 w-3.5 text-[#8B5CF6]" />
                      Back to all articles
                    </span>
                  </Link>
                )}

                {nextPost && (
                  <Link
                    to={`/blogs/${nextPost.slug}`}
                    className="group flex flex-col items-end rounded-xl border border-[#292933] bg-[#09090B] p-4 text-right transition-colors hover:border-[#8B5CF6]/60"
                  >
                    <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#A1A1AA]">
                      Next article
                      <ArrowRight className="h-3 w-3 text-[#8B5CF6]" />
                    </span>
                    <span className="mt-1.5 text-sm font-semibold leading-snug text-[#E4E4E7] group-hover:text-[#A78BFA]">
                      {nextPost.title}
                    </span>
                  </Link>
                )}
              </div>
            </footer>
          </article>

          {/* Right sticky editorial sidebar (Author + On this page TOC + Studio CTA) */}
          <aside className="border-t border-[#292933] bg-[#09090B] p-6 lg:border-t-0">
            <div className="space-y-5 lg:sticky lg:top-6">
              {/* Author block */}
              <div className="flex items-center gap-3 px-1">
                <div className="flex h-10 w-10 shrink-0 select-none items-center justify-center rounded-full border border-[#8B5CF6]/50 bg-[#8B5CF6]/15 text-xs font-bold tracking-wide text-[#C4B5FD]">
                  {post.author.initials}
                </div>
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-[#E4E4E7]">
                    {post.author.name}
                  </p>
                  <p className="truncate text-xs text-[#A1A1AA]">{post.author.role}</p>
                </div>
              </div>

              {/* On this page TOC card */}
              <div className="rounded-xl border border-[#292933] bg-[#121216]/80 p-4">
                <p className="text-xs font-semibold tracking-wide text-[#E4E4E7]">On this page</p>
                <nav aria-label="On this page" className="mt-3.5 space-y-2.5">
                  {post.sections.map((section) => {
                    const isActive = activeSectionId === section.id;
                    return (
                      <button
                        key={section.id}
                        type="button"
                        onClick={() => handleTocClick(section.id)}
                        className={`block w-full text-left text-[13px] leading-snug transition-colors ${
                          isActive
                            ? 'font-medium text-[#8B5CF6] underline decoration-[#8B5CF6] decoration-2 underline-offset-4'
                            : 'text-[#A1A1AA] hover:text-[#E4E4E7]'
                        }`}
                      >
                        {section.title}
                      </button>
                    );
                  })}
                </nav>
              </div>

              {/* Related articles card */}
              {relatedPosts.length > 0 && (
                <div className="rounded-xl border border-[#292933] bg-[#121216]/65 p-4">
                  <p className="flex items-center gap-1.5 text-xs font-semibold text-[#E4E4E7]">
                    <BookOpen className="h-3.5 w-3.5 text-[#8B5CF6]" />
                    More from Noteloo
                  </p>
                  <div className="mt-3 space-y-3">
                    {relatedPosts.map((related) => (
                      <Link
                        key={related.slug}
                        to={`/blogs/${related.slug}`}
                        className="group block rounded-lg border border-transparent p-1.5 -mx-1.5 transition-colors hover:border-[#292933] hover:bg-[#1C1C23]/60"
                      >
                        <p className="text-xs font-medium leading-snug text-[#E4E4E7] group-hover:text-[#A78BFA]">
                          {related.title}
                        </p>
                        <p className="mt-1 text-[11px] text-[#71717A]">{related.readingTime}</p>
                      </Link>
                    ))}
                  </div>
                </div>
              )}

              {/* Try the engine CTA card */}
              <div className="rounded-xl border border-[#8B5CF6]/35 bg-[#8B5CF6]/[0.08] p-4">
                <p className="text-xs font-semibold text-[#E4E4E7]">Experience the fast pipeline</p>
                <p className="mt-1 text-xs leading-relaxed text-[#A1A1AA]">
                  Drop any MIDI file into Noteloo Studio or the MIDI to Audio Converter and watch the live stage telemetry in action.
                </p>
                <div className="mt-3 flex flex-col gap-2">
                  <Link
                    to="/studio/new"
                    className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#8B5CF6] px-3 py-2 text-xs font-medium text-white transition-colors hover:bg-[#7C3AED]"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    Open 3D Studio
                  </Link>
                  <Link
                    to="/converter"
                    className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#292933] bg-[#121216] px-3 py-2 text-xs font-medium text-[#E4E4E7] transition-colors hover:border-[#8B5CF6]/50"
                  >
                    <Music2 className="h-3.5 w-3.5 text-[#22D3EE]" />
                    MIDI to Audio Converter
                  </Link>
                </div>
              </div>
            </div>
          </aside>
        </div>
      </div>
    </div>
  );
}

export function BlogDetailPage(): React.JSX.Element {
  const { slug } = useParams<{ slug: string }>();
  const post = slug ? getBlogPostBySlug(slug) : undefined;

  if (!post) {
    return (
      <div className="flex min-h-full flex-col items-center justify-center bg-[#09090B] px-6 py-24 text-center text-[#E4E4E7]">
        <div className="max-w-md rounded-2xl border border-[#292933] bg-[#121216] p-8">
          <p className="text-xs font-semibold uppercase tracking-wider text-[#8B5CF6]">404</p>
          <h1 className="mt-2 text-xl font-bold text-[#E4E4E7]">Article not found</h1>
          <p className="mt-2 text-sm text-[#A1A1AA]">
            The article you are looking for does not exist or may have been moved.
          </p>
          <Link
            to="/blogs"
            className="mt-5 inline-flex items-center gap-2 rounded-lg bg-[#8B5CF6] px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-[#7C3AED]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to Noteloo Blog
          </Link>
        </div>
      </div>
    );
  }

  return <ArticleContent post={post} />;
}
