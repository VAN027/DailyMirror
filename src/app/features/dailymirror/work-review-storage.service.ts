import { Injectable } from '@angular/core';
import { DBSchema, openDB } from 'idb';
import { ReviewNote, SavedWorkReview } from './work-review.util';

interface WorkReviewDb extends DBSchema {
  reviews: { key: string; value: SavedWorkReview };
  notes: { key: string; value: ReviewNote };
}

@Injectable({ providedIn: 'root' })
export class WorkReviewStorageService {
  private readonly _db = openDB<WorkReviewDb>('dailymirror-work-reviews', 1, {
    upgrade: (db) => {
      db.createObjectStore('reviews', { keyPath: 'key' });
      db.createObjectStore('notes', { keyPath: 'id' });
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
}
