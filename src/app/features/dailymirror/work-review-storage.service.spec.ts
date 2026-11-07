import { WorkReviewStorageService } from './work-review-storage.service';
import { localReviewDraft } from './work-review.util';

describe('WorkReviewStorageService', () => {
  it('persists reviews and notes independently and filters daily reviews for a week', async () => {
    const store = new WorkReviewStorageService();
    const id = crypto.randomUUID();
    await store.saveNote({
      id,
      day: '2026-11-06',
      text: '临时会议',
      project: '',
      start: '',
      end: '',
    });
    await store.save({
      key: `test:${id}`,
      start: '2026-11-06',
      end: '2026-11-06',
      draft: localReviewDraft([]),
      sources: [],
      confirmed: true,
      updated: 1,
    });
    const reopened = new WorkReviewStorageService();
    expect((await reopened.get(`test:${id}`))?.confirmed).toBeTrue();
    expect(
      (await reopened.notes('2026-11-06', '2026-11-06')).some((note) => note.id === id),
    ).toBeTrue();
    expect(
      (await reopened.notes('2026-11-07', '2026-11-07')).some((note) => note.id === id),
    ).toBeFalse();
    expect(
      (await reopened.dailyReviews('2026-11-02', '2026-11-08')).some(
        (review) => review.key === `test:${id}`,
      ),
    ).toBeTrue();
  });
});
