import { afterEach, beforeEach, vi } from 'vitest';

/**
 * What diagram-js' canvas asks of SVG geometry and jsdom lacks: matrices, points and an element's
 * `transform` list, kept in its `transform` attribute as a browser does. Every box is empty, and
 * `getCTM` is the element's own matrix, which the canvas reads of its viewport only.
 */

class Matrix {
  a: number;
  b: number;
  c: number;
  d: number;
  e: number;
  f: number;
  constructor(a = 1, b = 0, c = 0, d = 1, e = 0, f = 0) {
    [this.a, this.b, this.c, this.d, this.e, this.f] = [a, b, c, d, e, f];
  }
  multiply(m: Matrix): Matrix {
    return new Matrix(
      this.a * m.a + this.c * m.b,
      this.b * m.a + this.d * m.b,
      this.a * m.c + this.c * m.d,
      this.b * m.c + this.d * m.d,
      this.a * m.e + this.c * m.f + this.e,
      this.b * m.e + this.d * m.f + this.f,
    );
  }
  translate(x: number, y: number): Matrix {
    return this.multiply(new Matrix(1, 0, 0, 1, x, y));
  }
  scale(s: number): Matrix {
    return this.multiply(new Matrix(s, 0, 0, s));
  }
  inverse(): Matrix {
    const { a, b, c, d, e, f } = this;
    const det = a * d - b * c;
    return new Matrix(d / det, -b / det, -c / det, a / det).translate(-e, -f);
  }
}

const createPoint = () => ({
  x: 0,
  y: 0,
  matrixTransform(m: Matrix) {
    return { x: m.a * this.x + m.c * this.y + m.e, y: m.b * this.x + m.d * this.y + m.f };
  },
});

const createTransform = (matrix = new Matrix()) => ({
  matrix,
  setTranslate(x: number, y: number) {
    this.matrix = new Matrix().translate(x, y);
  },
});

/** The matrix of an element's `transform` attribute, `null` without one. */
function matrixOf(el: Element): Matrix | null {
  const values = /^matrix\((.*)\)$/.exec(el.getAttribute('transform') ?? '')?.[1];
  return values === undefined ? null : new Matrix(...values.split(',').map(Number));
}

const transformOf = (el: Element) => ({
  baseVal: {
    clear: () => el.removeAttribute('transform'),
    appendItem({ matrix: m }: { matrix: Matrix }) {
      el.setAttribute('transform', `matrix(${[m.a, m.b, m.c, m.d, m.e, m.f].join()})`);
    },
    createSVGTransformFromMatrix: createTransform,
    consolidate() {
      const matrix = matrixOf(el);
      return matrix && createTransform(matrix);
    },
  },
});

/** Runs the file's tests with SVG geometry, so with diagram-js itself. */
export function withSvgGeometry(): void {
  const added = {
    transform: {
      get(this: Element) {
        return transformOf(this);
      },
    },
    getBBox: { value: () => ({ x: 0, y: 0, width: 0, height: 0 }) },
    getCTM: {
      value(this: Element) {
        return matrixOf(this) ?? new Matrix();
      },
    },
    createSVGMatrix: { value: () => new Matrix() },
    createSVGPoint: { value: createPoint },
    createSVGTransform: { value: () => createTransform() },
  };
  beforeEach(() => {
    vi.stubGlobal('SVGMatrix', Matrix);
    for (const [name, property] of Object.entries(added))
      Object.defineProperty(SVGElement.prototype, name, { ...property, configurable: true });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    for (const name of Object.keys(added)) Reflect.deleteProperty(SVGElement.prototype, name);
  });
}
