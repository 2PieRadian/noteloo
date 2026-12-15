import React, { useMemo } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowUpRight, Clock } from 'lucide-react';
import { BLOG_POSTS, getAllBlogTagsWithCounts } from '../content/blogPosts.js';

export function BlogsPage(): React.JSX.Element {
  const [searchParams, setSearchParams] = useSearchParams();
  const activeTag = searchParams.get('tag') ?? 'All';

  const tagCounts = useMemo(() => getAllBlogTagsWithCounts(), []);

  const filteredPosts = useMemo(() => {
    if (activeTag === 'All') return BLOG_POSTS;
    return BLOG_POSTS.filter((post) => post.tags.includes(activeTag));
  }, [activeTag]);

  const handleSelectTag = (tag: string): void => {
    if (tag === 'All') {
      setSearchParams({}, { replace: true });
    } else {
      setSearchParams({ tag }, { replace: true });
    }
  };

  return (
    <div className="min-h-full bg-[#09090B] text-[#E4E4E7]">
      {/* Magic UI style dotted editorial hero header */}
      <header className="relative border-b border-[#292933] bg-[#09090B] noteloo-blog-dots">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 bottom-0 h-24 bg-gradient-to-t from-[#09090B] via-[#09090B]/70 to-transparent"
        />
        <div className="relative mx-auto max-w-6xl px-6 pb-8 pt-10 md:pt-12">
          <h1 className="text-3xl font-bold tracking-tight text-[#E4E4E7] sm:text-4xl md:text-[42px] md:leading-[1.1]">
            Noteloo Blog
          </h1>
          <p className="mt-2.5 max-w-2xl text-sm leading-relaxed text-[#A1A1AA] sm:text-[15px]">
            Plain-English engineering stories, audio and video architecture deep dives, and updates from Noteloo.
          </p>

          {/* Horizontal tag filter bar with counts */}
          <div className="mt-7 flex flex-wrap items-center gap-2" role="tablist" aria-label="Filter articles by topic">
            <button
              type="button"
              role="tab"
              aria-selected={activeTag === 'All'}
              onClick={() => handleSelectTag('All')}
              className={`inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-xs font-medium transition-all ${
                activeTag === 'All'
                  ? 'border-[#8B5CF6] bg-[#8B5CF6] text-white shadow-[0_0_20px_rgba(139,92,246,0.28)]'
                  : 'border-[#292933] bg-[#121216]/90 text-[#A1A1AA] hover:border-[#8B5CF6]/50 hover:text-[#E4E4E7]'
              }`}
            >
              <span>All</span>
              <span
                className={`inline-flex min-w-[20px] items-center justify-center rounded px-1.5 py-0.5 text-[10px] font-semibold tabular-nums ${
                  activeTag === 'All'
                    ? 'bg-white/20 text-white'
                    : 'border border-[#292933] bg-[#1C1C23] text-[#A1A1AA]'
                }`}
              >
                {BLOG_POSTS.length}
              </span>
            </button>

            {tagCounts.map(({ tag, count }) => {
              const isSelected = activeTag === tag;
              return (
                <button
                  key={tag}
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  onClick={() => handleSelectTag(tag)}
                  className={`inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-xs font-medium transition-all ${
                    isSelected
                      ? 'border-[#8B5CF6] bg-[#8B5CF6] text-white shadow-[0_0_20px_rgba(139,92,246,0.28)]'
                      : 'border-[#292933] bg-[#121216]/90 text-[#A1A1AA] hover:border-[#8B5CF6]/50 hover:text-[#E4E4E7]'
                  }`}
                >
                  <span>{tag}</span>
                  <span
                    className={`inline-flex min-w-[20px] items-center justify-center rounded px-1.5 py-0.5 text-[10px] font-semibold tabular-nums ${
                      isSelected
                        ? 'bg-white/20 text-white'
                        : 'border border-[#292933] bg-[#1C1C23] text-[#A1A1AA]'
                    }`}
                  >
                    {count}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </header>

      {/* Bordered 3-column razor-hairline grid flush against hero divider */}
      <section className="mx-auto max-w-6xl px-6 pb-20">
        {filteredPosts.length === 0 ? (
          <div className="border-x border-b border-[#292933] bg-[#09090B] px-6 py-16 text-center">
            <p className="text-sm font-medium text-[#E4E4E7]">No articles found under &ldquo;{activeTag}&rdquo;.</p>
            <button
              type="button"
              onClick={() => handleSelectTag('All')}
              className="mt-4 inline-flex items-center rounded-lg border border-[#8B5CF6] bg-[#8B5CF6] px-3.5 py-1.5 text-xs font-medium text-white transition-colors hover:bg-[#7C3AED]"
            >
              Show all articles
            </button>
          </div>
        ) : (
          <div className="overflow-hidden border-x border-b border-[#292933] bg-[#09090B]">
            <div className="-mb-px -mr-px grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3">
              {filteredPosts.map((post) => (
                <Link
                  key={post.slug}
                  to={`/blogs/${post.slug}`}
                  className="group flex flex-col border-b border-r border-[#292933] bg-[#09090B] transition-colors hover:bg-[#121216]/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#8B5CF6]"
                >
                  {/* Full-bleed 16:9 editorial artwork */}
                  <div className="relative aspect-[16/9] w-full overflow-hidden border-b border-[#292933] bg-[#121216]">
                    <img
                      src={post.coverImage}
                      alt={post.coverAlt}
                      draggable={false}
                      className="h-full w-full select-none object-cover transition-transform duration-300 ease-out group-hover:scale-[1.03]"
                    />
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#09090B]/35 via-transparent to-transparent opacity-80 transition-opacity group-hover:opacity-40"
                    />
                  </div>

                  {/* Card body */}
                  <div className="flex flex-1 flex-col p-6">
                    <div className="mb-3 flex flex-wrap items-center gap-1.5">
                      {post.tags.slice(0, 2).map((tag) => (
                        <span
                          key={tag}
                          className="rounded border border-[#8B5CF6]/30 bg-[#8B5CF6]/10 px-2 py-0.5 text-[10px] font-medium text-[#C4B5FD]"
                        >
                          {tag}
                        </span>
                      ))}
                    </div>

                    <h2 className="text-[18px] font-semibold leading-snug tracking-tight text-[#E4E4E7] transition-colors group-hover:text-[#A78BFA]">
                      {post.title}
                    </h2>

                    <p className="mt-2.5 flex-1 text-[13.5px] leading-relaxed text-[#A1A1AA]">
                      {post.description}
                    </p>

                    <div className="mt-6 flex items-center justify-between gap-3 pt-1 text-xs text-[#71717A]">
                      <span>{post.date}</span>
                      <span className="inline-flex items-center gap-1 text-[#A1A1AA] transition-colors group-hover:text-[#8B5CF6]">
                        <Clock className="h-3 w-3" />
                        <span>{post.readingTime}</span>
                        <ArrowUpRight className="h-3.5 w-3.5 transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5" />
                      </span>
                    </div>
                  </div>
                </Link>
              ))}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
