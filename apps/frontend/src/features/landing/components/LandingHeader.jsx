import { Link } from "react-router-dom";
import { ArrowRight } from "lucide-react";
import logo from "../../../assets/vismed-logo.png";

export default function LandingHeader() {
  return (
    <header className="lp-header">
      <a className="lp-skip-link" href="#konten-utama">
        Lewati ke konten utama
      </a>

      <div className="lp-header-inner">
        <Link to="/" className="lp-brand" aria-label="Visual Medical — Beranda">
          <img
            src={logo}
            alt="Visual Medical"
            className="lp-brand-logo"
            width="42"
            height="42"
          />
        </Link>

        <div className="lp-nav-columns" aria-label="Identitas Visual Medical">
          <div className="lp-nav-col">
            <span className="lp-nav-heading">Visual Medical</span>
            <span className="lp-nav-static">Pencitraan Medis &amp; AI</span>
          </div>
          <div className="lp-nav-col">
            <span className="lp-nav-heading">Analisis Radiologi</span>
            <span className="lp-nav-static">Ekosistem PACS Terpadu</span>
          </div>
        </div>

        <div className="lp-header-actions">
          <Link to="/dashboard" className="lp-pill-cta">
            <span>Buka VisMed</span>
            <span className="lp-pill-arrow" aria-hidden="true">
              <ArrowRight size={15} strokeWidth={2.2} />
            </span>
          </Link>
        </div>
      </div>
    </header>
  );
}
