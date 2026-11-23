import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { TranslateModule } from '@ngx-translate/core';
import { of } from 'rxjs';
import { NavSearchComponent } from './nav-search.component';
import { SearchService } from '../../../pages/search-page/search.service';
import { SearchItem } from '../../../pages/search-page/search-page.model';

describe('NavSearchComponent', () => {
  const item = { id: 't1', title: '写周报' } as SearchItem;
  let search: jasmine.SpyObj<SearchService>;

  beforeEach(() => {
    search = jasmine.createSpyObj('SearchService', ['results$', 'navigateToItem']);
    search.results$.and.returnValue(of([item]));
    TestBed.configureTestingModule({
      imports: [NavSearchComponent, TranslateModule.forRoot()],
      providers: [provideNoopAnimations(), { provide: SearchService, useValue: search }],
    });
  });

  it('starts searching only after the user types, then opens the picked item in place', () => {
    const fixture = TestBed.createComponent(NavSearchComponent);
    const component = fixture.componentInstance;
    const picked = jasmine.createSpy();
    component.picked.subscribe(picked);
    fixture.detectChanges();
    expect(search.results$).not.toHaveBeenCalled();

    component.query.setValue('周报');
    fixture.detectChanges();
    expect(search.results$).toHaveBeenCalledTimes(1);
    expect(component.results()).toEqual([item]);

    component.pick(item);
    expect(search.navigateToItem).toHaveBeenCalledOnceWith(item);
    expect(component.query.value).toBe('');
    expect(picked).toHaveBeenCalledTimes(1);
  });
});
