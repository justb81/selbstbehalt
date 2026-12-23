// SPDX-FileCopyrightText: 2026 Bastian Rang and contributors
// SPDX-License-Identifier: Apache-2.0
import { fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import type { ComponentProps } from 'svelte';
import { describe, expect, it, vi } from 'vitest';

import type { ScanPreview } from '../ocr/preview';
import { assessImageQuality, QUALITY_OK_HINT, type QualityReport } from '../ocr/quality';
import { textToOcrResults } from '../ocr/scan-ocr';
import type { ScanResult } from '../ocr/scan-flow';
import type { OcrResult, ScanPage } from '../ocr/types';
import { flat, imageData } from '../test-utils/images';
import OCRScanner from './OCRScanner.svelte';

const SAMPLE = ['250  Blutentnahme  2,3  5,36', '75  Bericht  3,5  26,53'].join('\n');

function imagePage(): ScanPage {
  return { kind: 'image', image: imageData(1, 1) };
}

/**
 * A frame the quality gate (#279) waves through. Injected by every test that is
 * about something else — the one-pixel `imageData(1, 1)` those tests use is, quite
 * correctly, judged unusable, and each of them would otherwise stop at the
 * warning instead of exercising the flow it is actually testing.
 */
const OK_QUALITY: QualityReport = {
  ok: true,
  issues: [],
  metrics: { sharpness: 500, brightness: 140, contrast: 70, clipped: 0 },
};

/** The real verdict on a flat mid-gray frame — no hand-written expectations to drift. */
const BAD_QUALITY = assessImageQuality(flat(8, 8));

function stubCameraDeps(recognizeText = SAMPLE) {
  const stream = { id: 'cam-stream' } as unknown as MediaStream;
  return {
    stream,
    requestCameraStream: vi.fn(async () => stream),
    stopStream: vi.fn(),
    capturePhoto: vi.fn(async () => imageData(1, 1)),
    preprocess: vi.fn((img: ImageData) => img),
    recognize: vi.fn(async () => textToOcrResults(recognizeText)),
    assessQuality: vi.fn(() => OK_QUALITY),
    grabPreviewFrame: vi.fn(async () => imageData(1, 1)),
  };
}

function stubDeps(recognizeText = SAMPLE) {
  return {
    filesToPages: vi.fn(async () => [imagePage()]),
    preprocess: vi.fn((img: ImageData) => img),
    recognize: vi.fn(async () => textToOcrResults(recognizeText)),
    assessQuality: vi.fn(() => OK_QUALITY),
  };
}

function renderScanner(props: Partial<ComponentProps<typeof OCRScanner>>) {
  return render(OCRScanner, { props: { onScanned: vi.fn(), onSkip: vi.fn(), ...props } });
}

const button = (name: string | RegExp) => screen.getByRole('button', { name });
const findButton = (name: string | RegExp) => screen.findByRole('button', { name });

/** Presses the shutter once the camera is ready. */
async function shoot(name: string): Promise<void> {
  const shutter = await findButton(name);
  await waitFor(() => expect(shutter).toBeEnabled());
  await userEvent.click(shutter);
}

/** Drops one file on the picker — what the pages actually are is up to `deps`. */
async function uploadFile(): Promise<void> {
  await userEvent.upload(
    screen.getByLabelText('Rechnungsdateien (Bilder oder PDFs)'),
    new File(['x'], 'rechnung.png', { type: 'image/png' }),
  );
}

describe('OCRScanner', () => {
  it('captures a file, runs the pipeline and emits the parsed result', async () => {
    const onScanned = vi.fn<(r: ScanResult) => void>();
    const deps = stubDeps();
    renderScanner({ onScanned, deps });

    const input = screen.getByLabelText('Rechnungsdateien (Bilder oder PDFs)');
    const file = new File(['x'], 'rechnung.png', { type: 'image/png' });
    await userEvent.upload(input, file);

    await waitFor(() => expect(onScanned).toHaveBeenCalledOnce());
    expect(deps.filesToPages).toHaveBeenCalledWith([file]);
    expect(deps.preprocess).toHaveBeenCalled();

    const result = onScanned.mock.calls[0]?.[0] as ScanResult;
    expect(result.schedule).toBe('GOÄ');
    expect(result.parsed.positions).toHaveLength(2);
  });

  it('auto-detects the schedule from the recognised text (issue #183)', async () => {
    const onScanned = vi.fn<(r: ScanResult) => void>();
    const dentistSample = [
      'Zahnarztpraxis Dr. Beispiel',
      '30  Eingehende Untersuchung  2,3  14,51',
    ].join('\n');
    renderScanner({ onScanned, deps: stubDeps(dentistSample) });

    await userEvent.upload(
      screen.getByLabelText('Rechnungsdateien (Bilder oder PDFs)'),
      new File(['x'], 'r.png', { type: 'image/png' }),
    );

    await waitFor(() => expect(onScanned).toHaveBeenCalledOnce());
    const result = onScanned.mock.calls[0]?.[0] as ScanResult;
    expect(result.providerType).toBe('zahnarzt');
    expect(result.schedule).toBe('GOZ');
  });

  it('scans a file dropped onto the drop zone (issue #224)', async () => {
    const onScanned = vi.fn<(r: ScanResult) => void>();
    const deps = stubDeps();
    renderScanner({ onScanned, deps });

    const dropzone = screen.getByRole('presentation');
    const file = new File(['x'], 'rechnung.png', { type: 'image/png' });
    await fireEvent.drop(dropzone, { dataTransfer: { files: [file] } });

    await waitFor(() => expect(onScanned).toHaveBeenCalledOnce());
    expect(deps.filesToPages).toHaveBeenCalledWith([file]);
  });

  it('concatenates OCR results from a multi-page PDF into one parsed invoice', async () => {
    const page1 = ['250  Blutentnahme  2,3  5,36'].join('\n');
    const page2 = ['75  Bericht  3,5  26,53'].join('\n');
    const onScanned = vi.fn<(r: ScanResult) => void>();
    const deps = {
      filesToPages: vi.fn(async () => [imagePage(), imagePage()]),
      preprocess: vi.fn((img: ImageData) => img),
      // Each call returns OCR results for one page.
      recognize: vi
        .fn()
        .mockResolvedValueOnce(textToOcrResults(page1))
        .mockResolvedValueOnce(textToOcrResults(page2)),
      assessQuality: vi.fn(() => OK_QUALITY),
    };
    renderScanner({ onScanned, deps });

    await userEvent.upload(
      screen.getByLabelText('Rechnungsdateien (Bilder oder PDFs)'),
      new File(['x'], 'rechnung.pdf', { type: 'application/pdf' }),
    );

    await waitFor(() => expect(onScanned).toHaveBeenCalledOnce());
    const result = onScanned.mock.calls[0]?.[0] as ScanResult;
    // Both pages' positions must appear in the single result.
    expect(result.parsed.positions).toHaveLength(2);
    expect(deps.recognize).toHaveBeenCalledTimes(2);
  });

  it('skips preprocessing/OCR for a PDF text-layer page, running it only for the scanned page (issue #278)', async () => {
    const textLines = textToOcrResults(['250  Blutentnahme  2,3  5,36'].join('\n'));
    const scannedPage = ['75  Bericht  3,5  26,53'].join('\n');
    const onScanned = vi.fn<(r: ScanResult) => void>();
    const preprocess = vi.fn((img: ImageData) => img);
    const recognize = vi.fn(async () => textToOcrResults(scannedPage));
    const deps = {
      filesToPages: vi.fn(async (): Promise<ScanPage[]> => [
        { kind: 'text', lines: textLines },
        imagePage(),
      ]),
      preprocess,
      recognize,
      assessQuality: vi.fn(() => OK_QUALITY),
    };
    renderScanner({ onScanned, deps });

    await userEvent.upload(
      screen.getByLabelText('Rechnungsdateien (Bilder oder PDFs)'),
      new File(['x'], 'rechnung.pdf', { type: 'application/pdf' }),
    );

    await waitFor(() => expect(onScanned).toHaveBeenCalledOnce());
    // Only the image page went through preprocessing/OCR.
    expect(preprocess).toHaveBeenCalledTimes(1);
    expect(recognize).toHaveBeenCalledTimes(1);
    const result = onScanned.mock.calls[0]?.[0] as ScanResult;
    expect(result.parsed.positions).toHaveLength(2);
  });

  it('surfaces a recognition failure without emitting a result', async () => {
    const onScanned = vi.fn();
    const deps = stubDeps();
    deps.recognize = vi.fn(async () => {
      throw new Error('OCR kaputt');
    });
    renderScanner({ onScanned, deps });

    await userEvent.upload(
      screen.getByLabelText('Rechnungsdateien (Bilder oder PDFs)'),
      new File(['x'], 'r.png', { type: 'image/png' }),
    );

    expect(await screen.findByRole('alert')).toHaveTextContent('OCR kaputt');
    expect(onScanned).not.toHaveBeenCalled();
  });

  it('says why the last capture was not enough, and offers the same ways again', async () => {
    const image = imageData(4, 4);
    const notice = { title: 'Kaum lesbar', text: 'Erkannt ist nur die Praxis.', image };
    const { rerender } = renderScanner({ deps: stubDeps(), notice });

    await waitFor(() => expect(screen.getByRole('heading', { name: 'Kaum lesbar' })).toHaveFocus());
    expect(screen.getByText('Erkannt ist nur die Praxis.')).toBeInTheDocument();
    expect(button('Von Hand eintragen')).toBeInTheDocument();

    await rerender({ notice: null });
    expect(screen.queryByText('Kaum lesbar')).not.toBeInTheDocument();
  });

  it('scans an `autoFile` immediately on mount, without user interaction', async () => {
    const onScanned = vi.fn<(r: ScanResult) => void>();
    const deps = stubDeps();
    const autoFile = new File(['x'], 'geteilte-rechnung.pdf', { type: 'application/pdf' });
    renderScanner({ onScanned, deps, autoFile });

    await waitFor(() => expect(onScanned).toHaveBeenCalledOnce());
    expect(deps.filesToPages).toHaveBeenCalledWith([autoFile]);
  });
});

describe('OCRScanner camera (issues #280/#380)', () => {
  it('opens the in-app camera on the dedicated button of a computer', async () => {
    const deps = { ...stubCameraDeps(), cameraPlan: () => 'on-click' as const };
    renderScanner({ deps, openCamera: true });
    expect(deps.requestCameraStream).not.toHaveBeenCalled();

    await userEvent.click(button('Rechnung fotografieren'));

    await waitFor(() => expect(deps.requestCameraStream).toHaveBeenCalledOnce());
    expect(button('Seite aufnehmen')).toBeInTheDocument();
    expect(button('Schließen')).toBeInTheDocument();
  });

  it('opens by itself where the device is made for it, and closing leaves the screen', async () => {
    const deps = { ...stubCameraDeps(), cameraPlan: () => 'at-once' as const };
    renderScanner({ deps, openCamera: true, leaveHref: '/' });

    await waitFor(() => expect(deps.requestCameraStream).toHaveBeenCalledOnce());
    expect(screen.getByRole('link', { name: 'Schließen' })).toHaveAttribute('href', '/');
  });

  it('stays closed when the host does not ask for it, or hands over a file', async () => {
    const deps = { ...stubCameraDeps(), ...stubDeps(), cameraPlan: () => 'at-once' as const };
    renderScanner({ deps });
    const onScanned = vi.fn();
    const autoFile = new File(['x'], 'geteilt.pdf', { type: 'application/pdf' });
    renderScanner({ deps, onScanned, openCamera: true, autoFile });

    await waitFor(() => expect(onScanned).toHaveBeenCalledOnce());
    expect(deps.requestCameraStream).not.toHaveBeenCalled();
  });

  it('goes on by hand from the camera and from the choice', async () => {
    const onSkip = vi.fn();
    const deps = stubCameraDeps();
    renderScanner({ deps, onSkip });

    await userEvent.click(button('Von Hand eintragen'));
    expect(onSkip).toHaveBeenCalledOnce();

    await userEvent.click(button('Rechnung fotografieren'));
    await userEvent.click(await findButton('Von Hand'));
    expect(onSkip).toHaveBeenCalledTimes(2);
  });

  it('leads back to the form when the user came from there', async () => {
    const onSkip = vi.fn();
    const deps = { ...stubCameraDeps(), cameraPlan: () => 'at-once' as const };
    renderScanner({ deps, onSkip, openCamera: true, leaveHref: '/', resuming: true });

    await userEvent.click(await findButton('Schließen'));

    expect(onSkip).toHaveBeenCalledOnce();
  });

  it('shoots several sheets in one session, then releases the camera and reads them', async () => {
    const onScanned = vi.fn<(r: ScanResult) => void>();
    const deps = stubCameraDeps();
    renderScanner({ onScanned, deps });

    await userEvent.click(button('Rechnung fotografieren'));
    await shoot('Seite aufnehmen');
    // The camera stays open, and the shutter now offers another sheet.
    expect(deps.stopStream).not.toHaveBeenCalled();
    expect(await screen.findByText('1 Seite aufgenommen')).toBeInTheDocument();

    await shoot('Weitere Seite aufnehmen');
    expect(await screen.findByText('2 Seiten aufgenommen')).toBeInTheDocument();
    expect(onScanned).not.toHaveBeenCalled();

    await userEvent.click(button('Fertig'));

    await waitFor(() => expect(onScanned).toHaveBeenCalledOnce());
    expect(deps.capturePhoto).toHaveBeenCalledTimes(2);
    expect(deps.capturePhoto).toHaveBeenCalledWith(deps.stream, expect.anything());
    expect(deps.recognize).toHaveBeenCalledTimes(2);
    expect(deps.stopStream).toHaveBeenCalledWith(deps.stream);
  });

  it('takes one photo per press, however often the shutter is hit', async () => {
    const deps = stubCameraDeps();
    let deliver: (image: ImageData) => void = () => {};
    deps.capturePhoto = vi.fn(() => new Promise<ImageData>((resolve) => (deliver = resolve)));
    renderScanner({ deps });

    await userEvent.click(button('Rechnung fotografieren'));
    await shoot('Seite aufnehmen');
    expect(button('Seite aufnehmen')).toBeDisabled();
    await userEvent.click(button('Seite aufnehmen'));
    deliver(imageData(1, 1));

    expect(await screen.findByText('1 Seite aufgenommen')).toBeInTheDocument();
    expect(deps.capturePhoto).toHaveBeenCalledOnce();

    // „Fertig" waits for a photo that is still on its way instead of losing it.
    await shoot('Weitere Seite aufnehmen');
    expect(button('Fertig')).toBeDisabled();
    expect(button('1 Seite ansehen')).toBeDisabled();
    deliver(imageData(1, 1));
    await waitFor(() => expect(button('Fertig')).toBeEnabled());
    expect(screen.getByText('2 Seiten aufgenommen')).toBeInTheDocument();
  });

  it('returns to the choice when closed without a page', async () => {
    const onScanned = vi.fn();
    const deps = stubCameraDeps();
    renderScanner({ onScanned, deps });

    await userEvent.click(button('Rechnung fotografieren'));
    await waitFor(() => expect(button('Seite aufnehmen')).toBeEnabled());
    await userEvent.click(button('Schließen'));

    expect(deps.stopStream).toHaveBeenCalledWith(deps.stream);
    expect(onScanned).not.toHaveBeenCalled();
    expect(button('Rechnung fotografieren')).toBeInTheDocument();
  });

  it('keeps the pages when closed, shows them and lets the user delete or add', async () => {
    const onScanned = vi.fn();
    const deps = stubCameraDeps();
    renderScanner({ onScanned, deps });

    await userEvent.click(button('Rechnung fotografieren'));
    await shoot('Seite aufnehmen');
    await shoot('Weitere Seite aufnehmen');
    await userEvent.click(button('Schließen'));

    expect(screen.getByRole('heading', { name: '2 Seiten aufgenommen' })).toHaveFocus();
    await userEvent.click(button('Seite 2 löschen'));
    expect(screen.getByRole('heading', { name: '1 Seite aufgenommen' })).toBeInTheDocument();

    await userEvent.click(button('Weitere Seite'));
    await shoot('Weitere Seite aufnehmen');
    await userEvent.click(button('2 Seiten ansehen'));
    expect(screen.getByRole('heading', { name: '2 Seiten aufgenommen' })).toBeInTheDocument();

    await userEvent.click(button('Seite 1 löschen'));
    await userEvent.click(button('Seite 1 löschen'));
    expect(button('Rechnung fotografieren')).toBeInTheDocument();
    expect(onScanned).not.toHaveBeenCalled();
  });

  it('releases the camera when torn down mid-preview (LED must not stay on)', async () => {
    const deps = stubCameraDeps();
    const { unmount } = renderScanner({ deps });

    await userEvent.click(button('Rechnung fotografieren'));
    await waitFor(() => expect(button('Seite aufnehmen')).toBeEnabled());
    unmount();

    expect(deps.stopStream).toHaveBeenCalledWith(deps.stream);
  });

  it('releases a camera that was granted only after the user had left', async () => {
    const deps = stubCameraDeps();
    let grant: (stream: MediaStream) => void = () => {};
    deps.requestCameraStream = vi.fn(
      () => new Promise<MediaStream>((resolve) => (grant = resolve)),
    );
    const { unmount } = renderScanner({ deps });

    await userEvent.click(button('Rechnung fotografieren'));
    unmount();
    expect(deps.stopStream).not.toHaveBeenCalled();
    grant(deps.stream);

    await waitFor(() => expect(deps.stopStream).toHaveBeenCalledWith(deps.stream));
  });

  it('names a refused camera and offers the other ways', async () => {
    const deps = stubCameraDeps();
    deps.requestCameraStream = vi.fn(async () => {
      throw new Error('Kamerazugriff wurde abgelehnt.');
    });
    renderScanner({ deps });

    await userEvent.click(button('Rechnung fotografieren'));

    expect(await screen.findByRole('alert')).toHaveTextContent('Kamerazugriff wurde abgelehnt.');
    expect(button('PDF oder Bild wählen')).toBeInTheDocument();
  });

  it('reads a file at once after the camera did not start', async () => {
    const onScanned = vi.fn<(r: ScanResult) => void>();
    const requestCameraStream = vi.fn(async () => {
      throw new Error('Keine Kamera gefunden.');
    });
    const deps = {
      ...stubCameraDeps(),
      ...stubDeps(),
      requestCameraStream,
      cameraPlan: () => 'at-once' as const,
    };
    renderScanner({ onScanned, deps, openCamera: true });
    await screen.findByText('Keine Kamera gefunden.');

    // Straight on the field, as assistive technology does it, not through its button.
    await uploadFile();

    await waitFor(() => expect(onScanned).toHaveBeenCalledOnce());
    expect(screen.queryByRole('button', { name: 'Fertig' })).not.toBeInTheDocument();
  });

  it('keeps the earlier pages when a photo fails', async () => {
    const deps = stubCameraDeps();
    renderScanner({ deps });
    await userEvent.click(button('Rechnung fotografieren'));
    await shoot('Seite aufnehmen');
    deps.capturePhoto.mockRejectedValueOnce(new Error('Kamerabild ist noch nicht bereit.'));
    await shoot('Weitere Seite aufnehmen');

    expect(await screen.findByRole('alert')).toHaveTextContent('Kamerabild ist noch nicht bereit.');
    expect(screen.getByRole('heading', { name: '1 Seite aufgenommen' })).toBeInTheDocument();
    expect(deps.stopStream).toHaveBeenCalledWith(deps.stream);
  });
});

describe('OCRScanner with the camera app of the phone (issue #380)', () => {
  const photo = () => new File(['x'], 'image.jpg', { type: 'image/jpeg' });
  const takePhoto = () =>
    userEvent.upload(screen.getByLabelText('Foto aus der Kamera-App'), photo());

  it('collects photo by photo and reads them on „Fertig“', async () => {
    const onScanned = vi.fn();
    const deps = { ...stubCameraDeps(), ...stubDeps(), cameraPlan: () => 'camera-app' as const };
    renderScanner({ onScanned, deps, openCamera: true });

    // A browser opens the camera app on a tap only.
    const click = vi.spyOn(screen.getByLabelText('Foto aus der Kamera-App'), 'click');
    expect(click).not.toHaveBeenCalled();
    await userEvent.click(button('Rechnung fotografieren'));
    expect(click).toHaveBeenCalledOnce();

    await takePhoto();
    expect(await screen.findByRole('heading', { name: '1 Seite aufgenommen' })).toBeInTheDocument();
    await userEvent.click(button('Weitere Seite'));
    await takePhoto();
    expect(
      await screen.findByRole('heading', { name: '2 Seiten aufgenommen' }),
    ).toBeInTheDocument();
    expect(onScanned).not.toHaveBeenCalled();
    await userEvent.click(button('Fertig'));

    await waitFor(() => expect(onScanned).toHaveBeenCalledOnce());
    expect(deps.recognize).toHaveBeenCalledTimes(2);
    expect(deps.requestCameraStream).not.toHaveBeenCalled();
  });
});

describe('OCRScanner capture-quality gate (issue #279)', () => {
  /** Verdicts in the order the pages are judged; the last one stays. */
  const verdicts = (...reports: QualityReport[]) => {
    const queue = [...reports];
    return vi.fn(() => (queue.length > 1 ? queue.shift()! : queue[0]!));
  };

  it('asks before recognising instead of burning an OCR run on an unusable frame', async () => {
    const onScanned = vi.fn();
    const deps = { ...stubDeps(), assessQuality: vi.fn(() => BAD_QUALITY) };
    renderScanner({ onScanned, deps });

    await uploadFile();

    // The root cause is the headline, and there is advice for every problem found.
    const [cause] = BAD_QUALITY.issues;
    expect(
      await screen.findByRole('heading', { name: `Die Aufnahme ${cause!.finding}` }),
    ).toHaveFocus();
    for (const issue of BAD_QUALITY.issues) {
      expect(screen.getByText(new RegExp(issue.hint))).toBeInTheDocument();
    }
    expect(deps.recognize).not.toHaveBeenCalled();
    expect(onScanned).not.toHaveBeenCalled();
  });

  it('recognises anyway when the user leaves it as it is (never blocking)', async () => {
    const onScanned = vi.fn<(r: ScanResult) => void>();
    const deps = { ...stubDeps(), assessQuality: vi.fn(() => BAD_QUALITY) };
    renderScanner({ onScanned, deps });

    await uploadFile();
    await userEvent.click(await findButton('So lassen'));

    await waitFor(() => expect(onScanned).toHaveBeenCalledOnce());
    expect(deps.recognize).toHaveBeenCalledOnce();
  });

  it('retakes only the bad sheet, in its place, and reads on by itself', async () => {
    const onScanned = vi.fn<(r: ScanResult, p: ScanPreview) => void>();
    const deps = stubCameraDeps();
    // Told apart by width, which the preview keeps.
    const [first, blurred, third, retaken] = [1, 2, 3, 4].map((width) => imageData(width, 1));
    for (const image of [first, blurred, third, retaken]) {
      deps.capturePhoto.mockResolvedValueOnce(image!);
    }
    // The live preview asks the same judge, so decide by the frame.
    deps.grabPreviewFrame = vi.fn(async () => imageData(9, 1));
    const assessQuality = vi.fn((image: ImageData) =>
      image.width === 2 ? BAD_QUALITY : OK_QUALITY,
    );
    renderScanner({ onScanned, deps: { ...deps, assessQuality } });

    await userEvent.click(button('Rechnung fotografieren'));
    await shoot('Seite aufnehmen');
    await shoot('Weitere Seite aufnehmen');
    await shoot('Weitere Seite aufnehmen');
    await userEvent.click(button('Fertig'));

    const finding = BAD_QUALITY.issues[0]!.finding;
    expect(await screen.findByRole('heading', { name: `Seite 2 ${finding}` })).toBeInTheDocument();
    expect(screen.getByText(/Die anderen Seiten bleiben erhalten/)).toBeInTheDocument();
    expect(deps.recognize).not.toHaveBeenCalled();

    await userEvent.click(button('Seite 2 neu aufnehmen'));
    await shoot('Seite 2 neu aufnehmen');

    await waitFor(() => expect(onScanned).toHaveBeenCalledOnce());
    const preview = onScanned.mock.calls[0]![1];
    expect(preview.pages.map((p) => p.kind === 'image' && [p.documentPage, p.sourceWidth])).toEqual(
      [
        [1, 1],
        [2, 4],
        [3, 3],
      ],
    );
  });

  it('keeps the bad sheet when its retake is broken off', async () => {
    const deps = { ...stubCameraDeps(), assessQuality: verdicts(BAD_QUALITY) };
    renderScanner({ deps });

    await userEvent.click(button('Rechnung fotografieren'));
    await shoot('Seite aufnehmen');
    await userEvent.click(button('Fertig'));
    await userEvent.click(await findButton('Neu aufnehmen'));
    await userEvent.click(await findButton('Schließen'));

    expect(button('So lassen')).toBeInTheDocument();
  });

  it('replaces the bad sheet of a file selection by another file', async () => {
    const onScanned = vi.fn<(r: ScanResult) => void>();
    const deps = {
      ...stubDeps(),
      filesToPages: vi
        .fn<(files: File[]) => Promise<ScanPage[]>>()
        .mockResolvedValueOnce([imagePage(), imagePage()])
        .mockResolvedValueOnce([imagePage()]),
      assessQuality: verdicts(OK_QUALITY, BAD_QUALITY, OK_QUALITY),
    };
    renderScanner({ onScanned, deps });

    await uploadFile();
    await userEvent.click(await findButton('Seite 2 ersetzen'));
    await uploadFile();

    await waitFor(() => expect(onScanned).toHaveBeenCalledOnce());
    expect(deps.recognize).toHaveBeenCalledTimes(2);
  });

  it('never asks about a PDF read entirely from its text layer (no image to fault)', async () => {
    const onScanned = vi.fn<(r: ScanResult) => void>();
    const assessQuality = vi.fn(() => BAD_QUALITY);
    const deps = {
      ...stubDeps(),
      filesToPages: vi.fn(async (): Promise<ScanPage[]> => [
        { kind: 'text', lines: textToOcrResults(SAMPLE) },
      ]),
      assessQuality,
    };
    renderScanner({ onScanned, deps });

    await uploadFile();

    await waitFor(() => expect(onScanned).toHaveBeenCalledOnce());
    expect(assessQuality).not.toHaveBeenCalled();
  });

  // Only rasterised pages are judged, so counting those would name the wrong sheet (#362).
  it('names the failing document page, not its position among the image pages', async () => {
    const deps = {
      ...stubDeps(),
      filesToPages: vi.fn(async (): Promise<ScanPage[]> => [
        { kind: 'text', lines: textToOcrResults(SAMPLE) },
        { kind: 'image', image: flat(8, 8) },
      ]),
      assessQuality: vi.fn(() => BAD_QUALITY),
    };
    renderScanner({ deps });

    await uploadFile();

    expect(await findButton('Seite 2 ersetzen')).toBeInTheDocument();
  });
});

describe('OCRScanner while reading', () => {
  it('says which page it is at, and forgets everything on cancel', async () => {
    const onScanned = vi.fn();
    let finishPage: (lines: OcrResult[]) => void = () => {};
    const deps = {
      ...stubDeps(),
      filesToPages: vi.fn(async () => [imagePage(), imagePage()]),
      recognize: vi.fn(() => new Promise<OcrResult[]>((resolve) => (finishPage = resolve))),
    };
    renderScanner({ onScanned, deps });

    await uploadFile();
    expect(await screen.findByText('Seite 1 von 2')).toBeInTheDocument();
    expect(screen.getByText('rechnung.png')).toBeInTheDocument();
    await waitFor(() => expect(deps.recognize).toHaveBeenCalledOnce());
    finishPage(textToOcrResults(SAMPLE));
    expect(await screen.findByText('Seite 2 von 2')).toBeInTheDocument();

    await userEvent.click(button('Abbrechen'));
    finishPage(textToOcrResults(SAMPLE));

    expect(await findButton('Rechnung fotografieren')).toBeInTheDocument();
    await Promise.resolve();
    expect(onScanned).not.toHaveBeenCalled();
  });

  it('scans a file that is handed in only after mounting', async () => {
    const onScanned = vi.fn();
    const deps = stubDeps();
    const { rerender } = renderScanner({ onScanned, deps, autoFile: null });
    const autoFile = new File(['x'], 'geteilt.pdf', { type: 'application/pdf' });
    await rerender({ autoFile });

    await waitFor(() => expect(onScanned).toHaveBeenCalledOnce());
    expect(deps.filesToPages).toHaveBeenCalledWith([autoFile]);
  });
});

// The review screen draws the recognised lines on these, so a page missing from
// the preview is a page the user cannot check a suspect Ziffer against (#362).
describe('OCRScanner page previews (issue #362)', () => {
  it('gives a text-layer page an entry of its own, carrying its lines', async () => {
    const onScanned = vi.fn<(r: ScanResult, p: ScanPreview) => void>();
    const lines = textToOcrResults(SAMPLE);
    const deps = {
      filesToPages: vi.fn(async (): Promise<ScanPage[]> => [{ kind: 'text', lines }]),
      preprocess: vi.fn((img: ImageData) => img),
      recognize: vi.fn(async () => []),
      assessQuality: vi.fn(() => OK_QUALITY),
    };
    renderScanner({ onScanned, deps });

    await uploadFile();

    await waitFor(() => expect(onScanned).toHaveBeenCalledOnce());
    const preview = onScanned.mock.calls[0]?.[1] as ScanPreview;
    expect(preview.pages).toEqual([{ kind: 'text', documentPage: 1 }]);
    expect(preview.documentPageCount).toBe(1);
    expect(preview.lines.map((l) => l.text)).toEqual(lines.map((l) => l.text));
    expect(preview.lines.every((l) => l.pageIndex === 0)).toBe(true);
  });

  it('keeps both kinds of a mixed PDF in document order, with their own lines', async () => {
    const onScanned = vi.fn<(r: ScanResult, p: ScanPreview) => void>();
    const deps = {
      filesToPages: vi.fn(async (): Promise<ScanPage[]> => [
        { kind: 'text', lines: textToOcrResults('250  Blutentnahme  2,3  5,36') },
        imagePage(),
      ]),
      preprocess: vi.fn((img: ImageData) => img),
      recognize: vi.fn(async () => textToOcrResults('75  Bericht  3,5  26,53')),
      assessQuality: vi.fn(() => OK_QUALITY),
    };
    renderScanner({ onScanned, deps });

    await uploadFile();

    await waitFor(() => expect(onScanned).toHaveBeenCalledOnce());
    const preview = onScanned.mock.calls[0]?.[1] as ScanPreview;
    expect(preview.pages.map((p) => [p.kind, p.documentPage])).toEqual([
      ['text', 1],
      ['image', 2],
    ]);
    expect(preview.documentPageCount).toBe(2);
    expect(preview.lines).toHaveLength(2);
    expect(preview.lines[0]).toMatchObject({ pageIndex: 0, text: '250  Blutentnahme  2,3  5,36' });
    expect(preview.lines[1]).toMatchObject({ pageIndex: 1, text: '75  Bericht  3,5  26,53' });
  });
});

describe('OCRScanner live capture hints (issue #281)', () => {
  function stubLiveDeps(quality: QualityReport) {
    const stream = { id: 'cam-stream' } as unknown as MediaStream;
    return {
      stream,
      requestCameraStream: vi.fn(async () => stream),
      stopStream: vi.fn(),
      capturePhoto: vi.fn(async () => imageData(1, 1)),
      grabPreviewFrame: vi.fn(async () => imageData(1, 1)),
      preprocess: vi.fn((img: ImageData) => img),
      recognize: vi.fn(async () => textToOcrResults(SAMPLE)),
      assessQuality: vi.fn(() => quality),
    };
  }

  it('shows the root-cause hint while the preview is poor', async () => {
    const deps = stubLiveDeps(BAD_QUALITY);
    renderScanner({ onScanned: vi.fn(), deps });

    await userEvent.click(screen.getByRole('button', { name: 'Rechnung fotografieren' }));

    expect(await screen.findByText(BAD_QUALITY.issues[0]!.liveHint)).toBeInTheDocument();
  });

  it('shows the all-clear once the preview passes', async () => {
    const deps = stubLiveDeps(OK_QUALITY);
    renderScanner({ onScanned: vi.fn(), deps });

    await userEvent.click(screen.getByRole('button', { name: 'Rechnung fotografieren' }));

    expect(await screen.findByText(QUALITY_OK_HINT)).toBeInTheDocument();
  });

  it('stops sampling once the preview is torn down', async () => {
    const deps = stubLiveDeps(OK_QUALITY);
    renderScanner({ onScanned: vi.fn(), deps });

    await userEvent.click(screen.getByRole('button', { name: 'Rechnung fotografieren' }));
    await screen.findByText(QUALITY_OK_HINT);

    await userEvent.click(button('Schließen'));
    const callsAtCancel = deps.grabPreviewFrame.mock.calls.length;

    // Well past one sampling interval: a retired loop must not tick again.
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(deps.grabPreviewFrame).toHaveBeenCalledTimes(callsAtCancel);
    expect(screen.queryByText(QUALITY_OK_HINT)).not.toBeInTheDocument();
  });
});

describe('OCRScanner multi-page image invoices', () => {
  const twoFiles = (): File[] => [
    new File(['a'], 'seite-1.png', { type: 'image/png' }),
    new File(['b'], 'seite-2.png', { type: 'image/png' }),
  ];

  it('scans a multi-sheet paper invoice picked as several files as one invoice', async () => {
    const onScanned = vi.fn<(r: ScanResult) => void>();
    const deps = {
      ...stubDeps(),
      filesToPages: vi.fn<(files: File[]) => Promise<ScanPage[]>>(async () => [
        imagePage(),
        imagePage(),
      ]),
    };
    renderScanner({ onScanned, deps });

    await userEvent.upload(
      screen.getByLabelText('Rechnungsdateien (Bilder oder PDFs)'),
      twoFiles(),
    );

    await waitFor(() => expect(onScanned).toHaveBeenCalledOnce());
    // The whole selection goes to the loader in one call, and both pages'
    // lines land in a single parsed invoice.
    expect(deps.filesToPages).toHaveBeenCalledOnce();
    expect(deps.filesToPages.mock.calls[0]?.[0]).toHaveLength(2);
    expect(deps.recognize).toHaveBeenCalledTimes(2);
  });

  // A file picker's FileList order is browser-defined, and a plain
  // lexicographic sort puts "10" before "2".
  it('orders a picked selection numerically by filename', async () => {
    const onScanned = vi.fn<(r: ScanResult) => void>();
    const deps = {
      ...stubDeps(),
      filesToPages: vi.fn<(files: File[]) => Promise<ScanPage[]>>(async () => [imagePage()]),
    };
    renderScanner({ onScanned, deps });

    await userEvent.upload(screen.getByLabelText('Rechnungsdateien (Bilder oder PDFs)'), [
      new File(['c'], 'seite-10.png', { type: 'image/png' }),
      new File(['a'], 'seite-2.png', { type: 'image/png' }),
    ]);

    await waitFor(() => expect(deps.filesToPages).toHaveBeenCalledOnce());
    const names = deps.filesToPages.mock.calls[0]![0].map((f) => f.name);
    expect(names).toEqual(['seite-2.png', 'seite-10.png']);
  });

  it('keeps the drop order, which the user chose', async () => {
    const onScanned = vi.fn<(r: ScanResult) => void>();
    const deps = {
      ...stubDeps(),
      filesToPages: vi.fn<(files: File[]) => Promise<ScanPage[]>>(async () => [imagePage()]),
    };
    const { container } = renderScanner({ onScanned, deps });

    const dropzone = container.querySelector('[role="presentation"]')!;
    await fireEvent.drop(dropzone, {
      dataTransfer: {
        files: [
          new File(['c'], 'seite-10.png', { type: 'image/png' }),
          new File(['a'], 'seite-2.png', { type: 'image/png' }),
        ],
      },
    });

    await waitFor(() => expect(deps.filesToPages).toHaveBeenCalledOnce());
    const names = deps.filesToPages.mock.calls[0]![0].map((f) => f.name);
    expect(names).toEqual(['seite-10.png', 'seite-2.png']);
  });

  it('does nothing when the selection is empty', async () => {
    const onScanned = vi.fn();
    const deps = stubDeps();
    const { container } = renderScanner({ onScanned, deps });

    const dropzone = container.querySelector('[role="presentation"]')!;
    await fireEvent.drop(dropzone, { dataTransfer: { files: [] } });

    expect(deps.filesToPages).not.toHaveBeenCalled();
    expect(onScanned).not.toHaveBeenCalled();
  });
});
