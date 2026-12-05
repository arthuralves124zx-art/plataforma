declare module "pdfjs-dist/legacy/build/pdf.mjs" {
  export const getDocument: (source: unknown) => { promise: Promise<any> };
  export const OPS: Record<string, number>;
  export const ImageKind: Record<string, number>;
  export const VerbosityLevel: Record<string, number>;
  export const GlobalWorkerOptions: { workerSrc: string; workerPort: unknown };
}

declare module "pdfjs-dist/legacy/build/pdf.worker.mjs" {
  export const WorkerMessageHandler: unknown;
}

declare module "pngjs" {
  export class PNG {
    width: number;
    height: number;
    data: Buffer;
    constructor(options?: { width?: number; height?: number; fill?: boolean });
    static sync: {
      write(png: PNG): Buffer;
      read(buffer: Buffer): PNG;
    };
  }
}

