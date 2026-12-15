import { Link } from "react-router-dom";
import { ArrowRight, Lock, Minus } from "lucide-react";
import "./styles/landing-tokens.css";
import "./styles/landing.css";
import heroVismedImaging from "../../assets/landing/hero-vismed-imaging.png";
import { PORTAL_GATEWAYS } from "./config/portalServices";
import LandingHeader from "./components/LandingHeader";

export default function LandingPage() {
  return (
    <div className="lp-root">
      <div className="lp-canvas">
        <LandingHeader />

        <main id="konten-utama" className="lp-hero">
          <div className="lp-hero-stage">
            <h1 className="lp-hero-wordmark">
              VisMed<sup className="lp-hero-reg">®</sup>
            </h1>
            <div className="lp-hero-visual-wrap">
              <img
                src={heroVismedImaging}
                alt="Ilustrasi 3D lensa pemindai radiologi dan lapisan citra medis transparan dengan partikel analisis AI Visual Medical"
                className="lp-hero-imaging-img"
              />
            </div>
          </div>

          <section className="lp-hero-dock" aria-label="Arah utama portal VisMed PACS">
            {PORTAL_GATEWAYS.map((gateway) => {
              const cardBody = (
                <>
                  <div className="lp-dock-card-top">
                    <span className={`lp-dock-tag is-${gateway.statusTone}`}>
                      <span className="lp-status-dot" aria-hidden="true" />
                      {gateway.statusBadge}
                    </span>
                    <span
                      className={`lp-dock-circle ${
                        gateway.interactive ? "is-primary" : "is-muted"
                      }`}
                      aria-hidden="true"
                    >
                      {gateway.interactive ? (
                        <ArrowRight size={15} strokeWidth={2.2} />
                      ) : gateway.id === "orthanc" ? (
                        <Lock size={14} strokeWidth={2} />
                      ) : (
                        <Minus size={14} strokeWidth={2} />
                      )}
                    </span>
                  </div>

                  <div className="lp-dock-card-body">
                    <h2 className="lp-dock-title">{gateway.title}</h2>
                    <p className="lp-dock-subtitle">{gateway.subtitle}</p>
                    <p className="lp-dock-desc">{gateway.description}</p>
                  </div>
                </>
              );

              if (gateway.interactive && gateway.path) {
                if (gateway.external) {
                  return (
                    <a
                      key={gateway.id}
                      href={gateway.path}
                      className="lp-dock-card lp-dock-primary"
                    >
                      {cardBody}
                    </a>
                  );
                }

                return (
                  <Link
                    key={gateway.id}
                    to={gateway.path}
                    className="lp-dock-card lp-dock-primary"
                  >
                    {cardBody}
                  </Link>
                );
              }

              return (
                <div
                  key={gateway.id}
                  className="lp-dock-card lp-dock-placeholder"
                  aria-disabled="true"
                >
                  {cardBody}
                </div>
              );
            })}
          </section>
        </main>

        <footer className="lp-footer">
          <span>© 2026 Visual Medical (VisMed)</span>
          <span>VisMed · OHIF · Orthanc</span>
        </footer>
      </div>
    </div>
  );
}
