import DiegoEspino504 from "../assets/diego-espino-504.webp";
import DiegoEspino576 from "../assets/diego-espino-576.webp";
import HectorOropesa from "../assets/hector-oropesa.webp";
import JeremyAshley504 from "../assets/jeremy-ashley-504.webp";
import JeremyAshley1008 from "../assets/jeremy-ashley-1008.webp";
import JeremyAshleyCard504 from "../assets/jeremy-ashley-card-504.webp";
import JeremyAshleyCard720 from "../assets/jeremy-ashley-card-720.webp";
import JeremyAshleyCard1008 from "../assets/jeremy-ashley-card-1008.webp";
import MichaelDiltz800 from "../assets/michael-diltz.webp";
import MichaelDiltz504 from "../assets/michael-diltz-504.webp";

// Team card photos at display size: 501px wide on desktop (1x), twice that for dense
// screens. `width` and `height` are the fallback file's own pixels. CSS sizes the box and
// crops with object-fit, so they never move the layout. See docs/context for regenerating.

// How wide the photo is drawn, which object-fit can push past the card's own width.
const SIZES = "(max-width: 650px) calc(100vw - 40px), (min-width: 1200px) 501px, 480px";

export const teamPhotos = {
  "Michael Diltz": {
    src: MichaelDiltz504,
    srcSet: `${MichaelDiltz504} 504w, ${MichaelDiltz800} 800w`,
    sizes: SIZES,
    width: 504,
    height: 630,
  },
  "Jeremy Ashley": {
    src: JeremyAshley504,
    srcSet: `${JeremyAshley504} 504w, ${JeremyAshley1008} 1008w`,
    sizes: SIZES,
    width: 504,
    height: 756,
    // A tall original: where the card is wide (phones, large screens) send only the band
    // around the focal point that such a card can show.
    wide: {
      media: "(max-width: 650px), (min-width: 1200px)",
      srcSet: `${JeremyAshleyCard504} 504w, ${JeremyAshleyCard720} 720w, ${JeremyAshleyCard1008} 1008w`,
      width: 504,
      height: 534,
    },
  },
  "Diego Espino": {
    src: DiegoEspino504,
    srcSet: `${DiegoEspino504} 504w, ${DiegoEspino576} 576w`,
    // Landscape: a card made taller by its opened bio draws it wider than the card itself.
    sizes: "(max-width: 650px) calc(100vw - 40px), 576px",
    width: 504,
    height: 412,
  },
  // The only source is 400px wide.
  "Hector Oropesa": {
    src: HectorOropesa,
    srcSet: `${HectorOropesa} 400w`,
    sizes: SIZES,
    width: 400,
    height: 400,
  },
};
