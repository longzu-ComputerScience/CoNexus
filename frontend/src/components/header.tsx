"use client";

import * as Menu from "@radix-ui/react-dropdown-menu";
import clsx from "clsx";
import { Bell, ChevronDown, LogOut, Menu as MenuIcon, Moon, Settings, Shield, Sun, Trophy, User, X } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState } from "react";
import useSWR from "swr";

import { apiSend, fetcher } from "@/lib/api";
import { authHref, hasRole, useMailAvailable, useMe, verificationPending } from "@/lib/auth";
import { Logo } from "./brand";
import { useToast } from "./toast";
import { Avatar, ButtonLink } from "./ui";

const NAV = [
  { href: "/", label: "Cuộc thi", match: (p: string) => p === "/" || p.startsWith("/competitions") || p.startsWith("/watching") },
  { href: "/me/teams", label: "Đội của tôi", match: (p: string) => p.startsWith("/me/teams") || p.startsWith("/teams") },
  { href: "/me/skills", label: "Hồ sơ năng lực", match: (p: string) => p.startsWith("/me/skills") },
  { href: "/assistant", label: "Trợ lý", match: (p: string) => p.startsWith("/assistant") },
];

function useTheme() {
  // Only shown inside menus that render after interaction, so server and client initial markup match.
  const [theme, setTheme] = useState<"light" | "dark" | null>(() => {
    if (typeof document === "undefined") return null;
    const attr = document.documentElement.dataset.theme as "light" | "dark" | undefined;
    return attr ?? (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
  });
  const toggle = () => {
    const next = theme === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    try {
      localStorage.setItem("conexus-theme", next);
    } catch {
      /* storage unavailable: the choice lasts for this page only */
    }
    setTheme(next);
  };
  return { theme, toggle };
}

export function Header() {
  const { me, loggedIn, mutate } = useMe();
  const pathname = usePathname();
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const { theme, toggle } = useTheme();
  const { data: notes } = useSWR<{ unread: number }>(loggedIn ? "/api/me/notifications?unread=true&limit=1" : null, fetcher, {
    refreshInterval: 60_000,
  });

  const [lastPath, setLastPath] = useState(pathname);
  if (pathname !== lastPath) {
    setLastPath(pathname);
    setOpen(false);
  }

  async function logout() {
    try {
      await apiSend("POST", "/api/auth/logout");
    } catch (e) {
      toast("bad", (e as Error).message);
      return;
    }
    // The session change clears every cached response of this account (SessionScope in providers).
    await mutate(undefined, { revalidate: true });
    toast("good", "Đã đăng xuất.");
    router.push("/");
    router.refresh();
  }

  return (
    <header className="sticky top-0 z-30 border-b border-line bg-surface/95 backdrop-blur supports-[backdrop-filter]:bg-surface/85">
      {/* From lg the bar is three columns of which the outer two share the free width equally, so the menu sits at the
          centre whatever the right side holds (sign-in buttons or the account). Below lg there is no room to centre it
          for a guest; it follows the logo, which keeps it just as still. */}
      <div className="mx-auto flex h-14 max-w-6xl items-center gap-4 px-4 sm:px-6 lg:grid lg:grid-cols-[1fr_auto_1fr] lg:gap-6">
        <Link href="/" className="shrink-0 justify-self-start text-ink" aria-label="CoNexus, trang chủ">
          <Logo className="h-6 w-auto" />
        </Link>
        <MainNav pathname={pathname} />
        <div className="ml-auto flex items-center gap-1.5 justify-self-end lg:ml-0">
          {loggedIn && (
            <Link
              href="/notifications"
              className="relative rounded-md p-2 text-ink-2 hover:bg-surface-2 hover:text-ink"
              aria-label={notes?.unread ? `Thông báo, ${notes.unread} chưa đọc` : "Thông báo"}
            >
              <Bell className="size-[18px]" />
              {notes?.unread ? (
                <span className="tabular absolute right-1 top-1 min-w-4 rounded-full bg-brand-strong px-1 text-center text-[10px] font-semibold leading-4 text-white">
                  {notes.unread > 9 ? "9+" : notes.unread}
                </span>
              ) : null}
            </Link>
          )}
          {me === null && (
            <div className="hidden items-center gap-2 sm:flex">
              <AuthLinks layout="bar" />
            </div>
          )}
          {loggedIn && me && (
            <Menu.Root>
              <Menu.Trigger className="hidden items-center gap-1.5 rounded-md py-1 pl-1 pr-2 hover:bg-surface-2 sm:flex" aria-label="Tài khoản">
                <Avatar name={me.display_name ?? me.email} size={28} />
                <ChevronDown className="size-3.5 text-ink-3" aria-hidden />
              </Menu.Trigger>
              <Menu.Portal>
                <Menu.Content align="end" sideOffset={6} className="z-50 min-w-56 rounded-md border border-line bg-surface p-1 shadow-pop animate-in">
                  <div className="px-2.5 py-2">
                    <p className="text-sm font-medium text-ink">{me.display_name}</p>
                    <p className="truncate text-[12px] text-ink-3">{me.email}</p>
                  </div>
                  <Menu.Separator className="my-1 h-px bg-line" />
                  <MenuLink href={`/u/${me.handle}`} icon={User}>Hồ sơ công khai</MenuLink>
                  <MenuLink href="/settings" icon={Settings}>Cài đặt</MenuLink>
                  {hasRole(me, "organizer") && <MenuLink href="/organizer" icon={Trophy}>Quản lý cuộc thi</MenuLink>}
                  {hasRole(me, "moderator") && <MenuLink href="/admin" icon={Shield}>Quản trị</MenuLink>}
                  <Menu.Item onSelect={toggle} className="flex cursor-pointer items-center gap-2.5 rounded-sm px-2.5 py-2 text-sm text-ink-2 outline-none data-[highlighted]:bg-surface-2 data-[highlighted]:text-ink">
                    {theme === "dark" ? <Sun className="size-4" /> : <Moon className="size-4" />}
                    {theme === "dark" ? "Giao diện sáng" : "Giao diện tối"}
                  </Menu.Item>
                  <Menu.Separator className="my-1 h-px bg-line" />
                  <Menu.Item onSelect={logout} className="flex cursor-pointer items-center gap-2.5 rounded-sm px-2.5 py-2 text-sm text-ink-2 outline-none data-[highlighted]:bg-surface-2 data-[highlighted]:text-ink">
                    <LogOut className="size-4" /> Đăng xuất
                  </Menu.Item>
                </Menu.Content>
              </Menu.Portal>
            </Menu.Root>
          )}
          <button
            className="rounded-md p-2 text-ink-2 hover:bg-surface-2 md:hidden"
            aria-label={open ? "Đóng menu" : "Mở menu"}
            aria-expanded={open}
            onClick={() => setOpen((o) => !o)}
          >
            {open ? <X className="size-5" /> : <MenuIcon className="size-5" />}
          </button>
        </div>
      </div>
      {open && (
        <nav className="border-t border-line bg-surface px-4 pb-4 pt-2 md:hidden animate-in" aria-label="Điều hướng">
          {NAV.map((n) => (
            <Link key={n.href} href={n.href} className={clsx("block rounded-md px-3 py-2.5 text-[15px]", n.match(pathname) ? "bg-surface-2 font-medium" : "text-ink-2")}>
              {n.label}
            </Link>
          ))}
          <div className="my-2 h-px bg-line" />
          {loggedIn && me ? (
            <>
              <Link href={`/u/${me.handle}`} className="block rounded-md px-3 py-2.5 text-ink-2">Hồ sơ công khai</Link>
              <Link href="/settings" className="block rounded-md px-3 py-2.5 text-ink-2">Cài đặt</Link>
              {hasRole(me, "organizer") && <Link href="/organizer" className="block rounded-md px-3 py-2.5 text-ink-2">Quản lý cuộc thi</Link>}
              {hasRole(me, "moderator") && <Link href="/admin" className="block rounded-md px-3 py-2.5 text-ink-2">Quản trị</Link>}
              <button onClick={toggle} className="block w-full rounded-md px-3 py-2.5 text-left text-ink-2">
                {theme === "dark" ? "Giao diện sáng" : "Giao diện tối"}
              </button>
              <button onClick={logout} className="block w-full rounded-md px-3 py-2.5 text-left text-ink-2">Đăng xuất</button>
            </>
          ) : (
            <div className="flex gap-2 pt-1">
              <AuthLinks layout="menu" />
            </div>
          )}
        </nav>
      )}
      {loggedIn && verificationPending(me) && <VerifyBanner />}
    </header>
  );
}

/**
 * The main menu on wide screens. Continuity, as in the team tabs (overlay.tsx): one teal underline on the header's lower
 * edge moves from the page left to the page opened, instead of a mark that jumps; on a page outside the menu it fades
 * out. It follows the route, not the pointer: hovering only tints an item, so a hover never looks like a choice. Until
 * the underline has measured its place (first paint), the current item draws its own in the same spot. With reduced
 * motion it moves at once (the global rule keeps only colour and opacity transitions).
 */
function MainNav({ pathname }: { pathname: string }) {
  const nav = useRef<HTMLElement>(null);
  const [bar, setBar] = useState<{ x: number; w: number; on: boolean; moved: boolean } | null>(null);
  const current = NAV.findIndex((n) => n.match(pathname));
  useEffect(() => {
    const el = nav.current;
    if (!el) return;
    const place = () => {
      const active = el.querySelector<HTMLElement>('[aria-current="page"]');
      if (!active) {
        setBar((b) => b && { ...b, on: false, moved: false });
        return;
      }
      if (!active.offsetWidth) return; // the menu is hidden (phone width): measured again when it shows
      // Under the label, not the item's padding, as the item's own underline is drawn.
      const label = getComputedStyle(active.firstElementChild as HTMLElement);
      const left = parseFloat(label.paddingLeft);
      const right = parseFloat(label.paddingRight);
      setBar((b) => ({ x: active.offsetLeft + left, w: active.offsetWidth - left - right, on: true, moved: Boolean(b?.on) }));
    };
    place();
    const ro = new ResizeObserver(place);
    ro.observe(el);
    return () => ro.disconnect();
  }, [current]);
  return (
    <nav
      ref={nav}
      data-indicator={bar ? "" : undefined}
      className="group/nav relative hidden gap-1 self-stretch justify-self-center md:flex"
      aria-label="Điều hướng chính"
    >
      {NAV.map((n, i) => (
        <Link
          key={n.href}
          href={n.href}
          aria-current={i === current ? "page" : undefined}
          className={clsx(
            "group/item relative flex items-center whitespace-nowrap text-sm focus-visible:outline-none",
            "after:pointer-events-none after:absolute after:inset-x-2.5 after:-bottom-px after:h-0.5 lg:after:inset-x-3",
            i === current ? "font-medium text-ink after:bg-brand group-data-[indicator]/nav:after:bg-transparent" : "text-ink-2 hover:text-ink",
          )}
        >
          <span className="rounded-md px-2.5 py-1.5 transition-[background-color] duration-(--motion-press) group-hover/item:bg-surface-2 group-focus-visible/item:outline-2 group-focus-visible/item:outline-offset-2 group-focus-visible/item:outline-[color:var(--focus)] lg:px-3">
            {n.label}
          </span>
        </Link>
      ))}
      {bar && (
        <span
          aria-hidden
          data-nav-indicator
          className={clsx(
            "pointer-events-none absolute -bottom-px left-0 h-0.5 w-px origin-left bg-brand",
            bar.moved
              ? "transition-[translate,scale,opacity] duration-(--motion-reveal) ease-(--motion-ease-move)"
              : "transition-opacity duration-(--motion-reveal)",
          )}
          style={{ translate: `${bar.x}px 0`, scale: `${bar.w} 1`, opacity: bar.on ? 1 : 0 }}
        />
      )}
    </nav>
  );
}

/**
 * "Đăng nhập" and "Tạo tài khoản", in the bar (from `sm` up) and in the phone menu, built the same way: both come back to
 * the page on screen with its query (a search, filters), so signing in never loses the place. Reading the query needs
 * a Suspense boundary on prerendered pages; until it resolves the links carry the path alone.
 */
function AuthLinks({ layout }: { layout: "bar" | "menu" }) {
  const pathname = usePathname();
  return (
    <Suspense fallback={<AuthLinkButtons back={pathname} layout={layout} />}>
      <AuthLinksWithQuery layout={layout} />
    </Suspense>
  );
}

function AuthLinksWithQuery({ layout }: { layout: "bar" | "menu" }) {
  const pathname = usePathname();
  const query = useSearchParams().toString();
  return <AuthLinkButtons back={query ? `${pathname}?${query}` : pathname} layout={layout} />;
}

function AuthLinkButtons({ back, layout }: { back: string; layout: "bar" | "menu" }) {
  // The login and register pages themselves have no page to come back to.
  const target = back.startsWith("/login") || back.startsWith("/register") ? "/" : back;
  const bar = layout === "bar";
  return (
    <>
      <ButtonLink href={authHref(target)} variant={bar ? "ghost" : "secondary"} size={bar ? "sm" : "md"} className={bar ? undefined : "flex-1"}>
        Đăng nhập
      </ButtonLink>
      <ButtonLink href={authHref(target, "register")} size={bar ? "sm" : "md"} className={bar ? undefined : "flex-1"}>
        Tạo tài khoản
      </ButtonLink>
    </>
  );
}

function MenuLink({ href, icon: Icon, children }: { href: string; icon: typeof User; children: React.ReactNode }) {
  return (
    <Menu.Item asChild>
      <Link href={href} className="flex items-center gap-2.5 rounded-sm px-2.5 py-2 text-sm text-ink-2 outline-none data-[highlighted]:bg-surface-2 data-[highlighted]:text-ink">
        <Icon className="size-4" /> {children}
      </Link>
    </Menu.Item>
  );
}

function VerifyBanner() {
  const toast = useToast();
  const mail = useMailAvailable();
  const [sent, setSent] = useState(false);
  async function resend() {
    try {
      const r = await apiSend<{ dev_link?: string }>("POST", "/api/auth/resend-verification");
      setSent(true);
      toast("good", "Đã gửi lại email xác nhận.");
      if (r.dev_link) console.info("Liên kết xác nhận (môi trường phát triển):", r.dev_link);
    } catch (e) {
      toast("bad", (e as Error).message);
    }
  }
  return (
    <div className="border-t border-line bg-accent-soft">
      <p className="mx-auto max-w-6xl px-4 py-2 text-[13px] text-ink-2 sm:px-6">
        Xác nhận email để gửi lời mời, tham gia danh sách tìm đội và gửi thông tin cuộc thi.{" "}
        {!mail ? (
          <span className="text-ink-3">Email xác nhận tạm thời chưa gửi được.</span>
        ) : sent ? (
          <span className="text-ink-3">Đã gửi. Kiểm tra hộp thư của bạn.</span>
        ) : (
          <button onClick={resend} className="link">Gửi lại email xác nhận</button>
        )}
      </p>
    </div>
  );
}
