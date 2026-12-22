import type { Metadata } from "next";
import Link from "next/link";
import "./globals.css";
import { signOutAction } from "./login/actions";
import { activeBrand, brandCss } from "@/brand/brands";
import { NoDatabaseError } from "@/db/client";
import { currentSession } from "@/services/request";

export function generateMetadata(): Metadata {
  const b = activeBrand();
  return { title: b.productName, description: b.tagline };
}

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const brand = activeBrand();
  let session: Awaited<ReturnType<typeof currentSession>> = null;
  let noDatabase = false;
  try {
    session = await currentSession();
  } catch (e) {
    if (!(e instanceof NoDatabaseError)) throw e;
    noDatabase = true;
  }
  return (
    <html lang="en">
      <head>
        {/* Brand tokens (src/brand/brands.ts). */}
        <style dangerouslySetInnerHTML={{ __html: brandCss(brand) }} />
      </head>
      <body>
        <a href="#main" className="skip-link">
          Skip to content
        </a>
        <div className="shell">
          <nav className="topnav" aria-label="Main">
            <Link href={session ? "/opportunities" : "/"} className="brand">
              {brand.productName}
            </Link>
            <span className="spacer" />
            {session ? (
              <>
                <Link href="/opportunities/profile">Company profile</Link>
                <Link href="/opportunities/library">Library</Link>
                <Link href="/opportunities/sources">Sources</Link>
                <Link href="/opportunities/connect">MCP Connect</Link>
                <Link href="/account">{session.user.role === "owner" ? "Account & team" : "Account"}</Link>
                <form action={signOutAction}>
                  <button type="submit" className="small">
                    Sign out
                  </button>
                </form>
              </>
            ) : (
              <>
                <Link href="/login" className="button small primary">
                  Sign in
                </Link>
              </>
            )}
          </nav>
          <main id="main">
            {noDatabase ? (
              <section className="card">
                <h1>Almost there</h1>
                <p>
                  No database is connected yet. In Cloudflare, open this Worker → <b>Settings</b> → <b>Bindings</b> → add a <b>D1 database</b> with
                  the variable name <code>DB</code>, then deploy again.
                </p>
              </section>
            ) : (
              children
            )}
          </main>
          <footer className="site-foot">
            <Link href="/showcase">Showcase</Link>
            {session && <Link href="/design">Design system</Link>}
          </footer>
        </div>
      </body>
    </html>
  );
}
