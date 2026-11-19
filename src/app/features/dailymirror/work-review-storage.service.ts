import { Injectable } from '@angular/core';
import { DBSchema, openDB } from 'idb';
import { ReviewKind, ReviewNote, SavedWorkReview } from './work-review.util';
import { ReportTemplate } from './report-template.util';

interface WorkReviewDb extends DBSchema {
  reviews: { key: string; value: SavedWorkReview };
  notes: { key: string; value: ReviewNote };
  templates: { key: string; value: ReportTemplate };
}

const LAST_TEMPLATE_KEY = 'dailymirror-report-template';

@Injectable({ providedIn: 'root' })
export class WorkReviewStorageService {
  private readonly _db = openDB<WorkReviewDb>('dailymirror-work-reviews', 2, {
    upgrade: (db, oldVersion) => {
      if (oldVersion < 1) {
        db.createObjectStore('reviews', { keyPath: 'key' });
        db.createObjectStore('notes', { keyPath: 'id' });
      }
      if (oldVersion < 2) db.createObjectStore('templates', { keyPath: 'id' });
    },
  });

  async get(key: string): Promise<SavedWorkReview | undefined> {
    return (await this._db).get('reviews', key);
  }
  async save(review: SavedWorkReview): Promise<void> {
    await (await this._db).put('reviews', review);
  }
  async saveNote(note: ReviewNote): Promise<void> {
    await (await this._db).put('notes', note);
  }
  async notes(start: string, end: string): Promise<ReviewNote[]> {
    return (await (await this._db).getAll('notes')).filter(
      (note) => note.day >= start && note.day <= end,
    );
  }
  async dailyReviews(start: string, end: string): Promise<SavedWorkReview[]> {
    return (await (await this._db).getAll('reviews')).filter(
      (review) =>
        review.start === review.end && review.start >= start && review.end <= end,
    );
  }
  /** Saved weekly reviews overlapping the period, used by monthly reports. */
  async weeklyReviews(start: string, end: string): Promise<SavedWorkReview[]> {
    return (await (await this._db).getAll('reviews')).filter(
      (review) =>
        review.key.startsWith('week:') && review.start <= end && review.end >= start,
    );
  }
  async templates(): Promise<ReportTemplate[]> {
    return (await this._db).getAll('templates');
  }
  async saveTemplate(template: ReportTemplate): Promise<void> {
    await (await this._db).put('templates', template);
  }
  async deleteTemplate(id: string): Promise<void> {
    await (await this._db).delete('templates', id);
  }
  lastTemplate(kind: ReviewKind): string | undefined {
    try {
      const value: unknown = JSON.parse(localStorage.getItem(LAST_TEMPLATE_KEY) || '{}');
      const id = (value as Record<string, unknown>)?.[kind];
      return typeof id === 'string' ? id : undefined;
    } catch {
      return undefined;
    }
  }
  setLastTemplate(kind: ReviewKind, id: string): void {
    try {
      const value: unknown = JSON.parse(localStorage.getItem(LAST_TEMPLATE_KEY) || '{}');
      localStorage.setItem(
        LAST_TEMPLATE_KEY,
        JSON.stringify({ ...(value as Record<string, string>), [kind]: id }),
      );
    } catch {
      // The choice is a convenience; failing to remember it must not block copying.
    }
  }
}
