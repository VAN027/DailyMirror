import { inject, Injectable, Injector } from '@angular/core';
import { toObservable } from '@angular/core/rxjs-interop';
import { Router } from '@angular/router';
import { combineLatest, Observable } from 'rxjs';
import { debounceTime, filter, map } from 'rxjs/operators';
import { TaskService } from '../../features/tasks/task.service';
import { DEFAULT_TAG, TODAY_TAG } from '../../features/tag/tag.const';
import { NoteService } from '../../features/note/note.service';
import { Note } from '../../features/note/note.model';
import { LayoutService } from '../../core-ui/layout/layout.service';
import { Project } from '../../features/project/project.model';
import { Tag } from '../../features/tag/tag.model';
import { ProjectService } from '../../features/project/project.service';
import { TagService } from '../../features/tag/tag.service';
import { Task } from '../../features/tasks/task.model';
import { resolveDisplayTagIds } from '../../features/tasks/util/resolve-display-tag-ids.util';
import { SearchItem } from './search-page.model';
import { NavigateToTaskService } from '../../core-ui/navigate-to-task/navigate-to-task.service';
import { Log } from '../../core/log';
import { MenuTreeService } from '../../features/menu-tree/menu-tree.service';

const MAX_RESULTS = 50;

/** Search shared by the search page and the sidebar search field. */
@Injectable({ providedIn: 'root' })
export class SearchService {
  private _taskService = inject(TaskService);
  private _projectService = inject(ProjectService);
  private _tagService = inject(TagService);
  private _navigateToTaskService = inject(NavigateToTaskService);
  private _noteService = inject(NoteService);
  private _router = inject(Router);
  private _layoutService = inject(LayoutService);
  private _menuTreeService = inject(MenuTreeService);
  private _injector = inject(Injector);

  /** Each call reloads the archive once, like opening the search page did before. */
  results$(
    searchTerm$: Observable<string>,
    includeCompleted$: Observable<boolean>,
  ): Observable<SearchItem[]> {
    return combineLatest([this._searchableItems$(), searchTerm$, includeCompleted$]).pipe(
      debounceTime(150),
      filter(([, searchTerm]) => typeof searchTerm === 'string'),
      map(([searchableItems, searchTerm, includeCompleted]) =>
        this._filter(searchableItems, searchTerm, !!includeCompleted),
      ),
    );
  }

  navigateToItem(item: SearchItem): void {
    if (!item) return;
    if (item.isNote) {
      const path = item.projectId
        ? `/project/${item.projectId}/tasks`
        : `/tag/TODAY/tasks`;
      this._router.navigate([path], { queryParams: { focusItem: item.id } }).then(() => {
        if (!this._layoutService.isShowNotes()) {
          this._layoutService.toggleNotes();
        }
      });
    } else {
      this._navigateToTaskService
        .navigate(item.id, item.isArchiveTask, { isFromSearch: true })
        .then(() => {});
    }
  }

  private _searchableItems$(): Observable<SearchItem[]> {
    let cachedArchiveItems: SearchItem[] | null = null;
    let archiveCacheInputs:
      | {
          archiveTasks: Task[];
          projects: Project[];
          tags: Tag[];
          projectFolderMap: Map<string, string>;
          tagFolderMap: Map<string, string>;
        }
      | undefined;

    return combineLatest([
      this._taskService.allTasks$,
      this._taskService.getArchivedTasks(),
      this._noteService.notes$,
      this._projectService.list$,
      this._tagService.tags$,
      toObservable(this._menuTreeService.projectFolderMap, { injector: this._injector }),
      toObservable(this._menuTreeService.tagFolderMap, { injector: this._injector }),
    ]).pipe(
      map(
        ([
          allTasks,
          archiveTasks,
          notes,
          projects,
          tags,
          projectFolderMap,
          tagFolderMap,
        ]) => {
          if (
            !cachedArchiveItems ||
            archiveCacheInputs?.archiveTasks !== archiveTasks ||
            archiveCacheInputs?.projects !== projects ||
            archiveCacheInputs?.tags !== tags ||
            archiveCacheInputs?.projectFolderMap !== projectFolderMap ||
            archiveCacheInputs?.tagFolderMap !== tagFolderMap
          ) {
            archiveCacheInputs = {
              archiveTasks,
              projects,
              tags,
              projectFolderMap,
              tagFolderMap,
            };
            cachedArchiveItems = this._mapTasksToSearchItems(
              true,
              archiveTasks,
              projects,
              tags,
              projectFolderMap,
              tagFolderMap,
            );
          }
          return [
            ...this._mapTasksToSearchItems(
              false,
              allTasks,
              projects,
              tags,
              projectFolderMap,
              tagFolderMap,
            ),
            ...this._mapNotesToSearchItems(notes, projects, projectFolderMap),
            ...cachedArchiveItems,
          ];
        },
      ),
    );
  }

  private _mapTasksToSearchItems(
    isArchiveTask: boolean,
    tasks: Task[],
    projects: Project[],
    tags: Tag[],
    projectFolderMap: Map<string, string>,
    tagFolderMap: Map<string, string>,
  ): SearchItem[] {
    const taskMap = new Map(tasks.map((t) => [t.id, t]));
    const projectMap = new Map(projects.map((p) => [p.id, p]));
    const tagMap = new Map(tags.map((t) => [t.id, t]));

    return tasks.map((task) => {
      const parent = task.parentId ? taskMap.get(task.parentId) : undefined;
      const tagId = resolveDisplayTagIds(task, parent)[0];
      const taskNotes = task.notes || '';

      return {
        id: task.id,
        title: task.title,
        taskNotes,
        searchText: `${task.title}\0${taskNotes}`.toLowerCase(),
        projectId: task.projectId || null,
        parentId: task.parentId || null,
        parentTitle: parent?.title ?? null,
        tagId,
        timeSpentOnDay: task.timeSpentOnDay,
        created: task.created,
        issueType: task.issueType || null,
        ctx: this._getContextIcon(
          task,
          projectMap,
          tagMap,
          tagId,
          projectFolderMap,
          tagFolderMap,
        ),
        isArchiveTask,
        isDone: !!task.isDone,
      };
    });
  }

  private _mapNotesToSearchItems(
    notes: Note[],
    projects: Project[],
    projectFolderMap: Map<string, string>,
  ): SearchItem[] {
    const projectMap = new Map(projects.map((p) => [p.id, p]));

    return notes.map((note) => {
      const title = note.content ? note.content.split('\n')[0] : 'Note';
      const ctx = note.projectId
        ? projectMap.get(note.projectId) || {
            ...DEFAULT_TAG,
            icon: 'comment',
            color: 'black',
          }
        : TODAY_TAG;

      let ctxTitle = ctx.title;
      if (note.projectId) {
        const folderPath = projectFolderMap.get(note.projectId);
        if (folderPath) {
          ctxTitle = `${folderPath.replace(/ › /g, ' > ')} > ${ctx.title}`;
        }
      }

      return {
        id: note.id,
        title,
        taskNotes: note.content || '',
        searchText: (note.content || '').toLowerCase(),
        projectId: note.projectId || null,
        parentId: null,
        parentTitle: null,
        tagId: note.projectId ? '' : TODAY_TAG.id,
        timeSpentOnDay: {},
        created: note.created,
        issueType: null,
        ctx: {
          ...ctx,
          title: ctxTitle,
          icon: (ctx as Tag).icon || (note.projectId && 'list') || 'comment',
        } as Tag | Project,
        isArchiveTask: false,
        isDone: false,
        isNote: true,
      };
    });
  }

  private _getContextIcon(
    task: Task,
    projectMap: Map<string, Project>,
    tagMap: Map<string, Tag>,
    tagId: string,
    projectFolderMap: Map<string, string>,
    tagFolderMap: Map<string, string>,
  ): Tag | Project {
    let context: Tag | Project | undefined = task.projectId
      ? projectMap.get(task.projectId)
      : tagMap.get(tagId);

    if (!context) {
      Log.err(`Could not find context for task: ${task.id}`);
      context = { ...DEFAULT_TAG, icon: 'help_outline', color: 'black' };
    }

    let title = context.title;
    if (task.projectId) {
      const folderPath = projectFolderMap.get(task.projectId);
      if (folderPath) {
        title = `${folderPath.replace(/ › /g, ' > ')} > ${context.title}`;
      }
    } else if (tagId && tagId !== TODAY_TAG.id) {
      const folderPath = tagFolderMap.get(tagId);
      if (folderPath) {
        title = `${folderPath.replace(/ › /g, ' > ')} > ${context.title}`;
      }
    }

    return {
      ...context,
      title,
      icon: (context as Tag).icon || (task.projectId && 'list') || null,
    };
  }

  private _filter(
    searchableItems: SearchItem[],
    searchTerm: string,
    includeCompleted: boolean,
  ): SearchItem[] {
    if (!searchTerm.trim()) {
      return [];
    }

    const lowerSearchTerm = searchTerm.toLowerCase();
    const result = searchableItems.filter(
      (task) =>
        (includeCompleted || (!task.isDone && !task.isArchiveTask)) &&
        task.searchText.includes(lowerSearchTerm),
    );

    return result.slice(0, MAX_RESULTS);
  }
}
