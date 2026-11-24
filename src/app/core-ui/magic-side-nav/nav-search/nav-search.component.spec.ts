import { fakeAsync, TestBed, tick } from '@angular/core/testing';
import { Router } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { TranslateModule } from '@ngx-translate/core';
import { of } from 'rxjs';
import { NavSearchComponent } from './nav-search.component';
import { SearchService } from '../../../pages/search-page/search.service';
import { SearchItem } from '../../../pages/search-page/search-page.model';

describe('NavSearchComponent', () => {
  const item = { id: 't1', title: '写周报' } as SearchItem;
  let search: jasmine.SpyObj<SearchService>;
  let router: jasmine.SpyObj<Router>;

  beforeEach(() => {
    search = jasmine.createSpyObj('SearchService', ['results$', 'navigateToItem']);
    search.results$.and.returnValue(of([item]));
    router = jasmine.createSpyObj('Router', ['navigate']);
    router.navigate.and.resolveTo(true);
    TestBed.configureTestingModule({
      imports: [NavSearchComponent, TranslateModule.forRoot()],
      providers: [
        provideNoopAnimations(),
        { provide: SearchService, useValue: search },
        { provide: Router, useValue: router },
      ],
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

  it('also lists matching settings and opens the settings page at them', fakeAsync(() => {
    const fixture = TestBed.createComponent(NavSearchComponent);
    const component = fixture.componentInstance;
    fixture.detectChanges();
    // Without loaded translations a key translates to itself.
    component.query.setValue('dm.capture.title');
    tick(150);
    const target = component.settingsResults()[0];
    expect(target.sectionKey).toBe('activity-capture');

    component.pick(target);
    expect(router.navigate).toHaveBeenCalledOnceWith(['/config'], {
      queryParams: jasmine.objectContaining({
        tab: 2,
        section: 'activity-capture',
        scroll: '.capture-section',
      }),
    });
    expect(search.navigateToItem).not.toHaveBeenCalled();
  }));
});
