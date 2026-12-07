import {
  Sprint,
  Task,
  Question,
  QuestionAnswer,
  User,
  Property,
  TasksApiResponse,
  PaginatedQuestionsResponse,
  QuestionSimilarityMode,
  SimilarQuestionsResponse,
  SprintDetailsPayload,
  SprintMeetingSummary,
  VoiceDraftResponse,
} from '../types';

function getStoredToken(): string | null {
  return localStorage.getItem('kanban_token');
}

function getApiBase(): string {
  if (typeof window === 'undefined') return '/api';

  const env = (import.meta as any).env;
  // En environnement de développement local avec Vite
  if (env && env.VITE_API_URL && !env.PROD) {
    return env.VITE_API_URL + '/api';
  }

  // Détection dynamique du dossier d'hébergement (ex: /kanban/ ou /)
  const pathname = window.location.pathname.replace(/\/index\.html.*$/, '');
  const cleanBase = pathname.endsWith('/') ? pathname.slice(0, -1) : pathname;
  return `${cleanBase}/api`;
}

export function isNetworkError(err: unknown): boolean {
  return err instanceof TypeError;
}

export function isAbortError(err: unknown): boolean {
  return (err instanceof DOMException || err instanceof Error) && err.name === 'AbortError';
}

export type QueryParamPrimitive = string | number | boolean | null | undefined;
export type QueryParamsInput = Record<string, QueryParamPrimitive | QueryParamPrimitive[]>;

export function buildQueryString(params?: QueryParamsInput): string {
  if (!params) return '';
  const searchParams = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') continue;
    if (Array.isArray(value)) {
      const arrayKey = key.endsWith('[]') ? key : `${key}[]`;
      for (const item of value) {
        if (item === undefined || item === null || item === '') continue;
        searchParams.append(arrayKey, String(item));
      }
    } else if (typeof value === 'boolean') {
      searchParams.append(key, value ? '1' : '0');
    } else {
      searchParams.append(key, String(value));
    }
  }
  const serialized = searchParams.toString();
  return serialized ? `?${serialized}` : '';
}

let unauthorizedHandler: (() => void) | null = null;

export function setUnauthorizedHandler(handler: (() => void) | null): void {
  unauthorizedHandler = handler;
}

async function request<T>(endpoint: string, options: RequestInit = {}): Promise<T> {
  const token = getStoredToken();
  const headers = new Headers(options.headers || {});
  if (
    options.body !== undefined &&
    !(options.body instanceof FormData) &&
    !headers.has('Content-Type')
  ) {
    headers.set('Content-Type', 'application/json');
  }
  headers.set('X-Requested-With', 'XMLHttpRequest');
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const apiBase = getApiBase();
  const cleanEndpoint = endpoint.startsWith('/') ? endpoint : `/${endpoint}`;
  const url = `${apiBase}${cleanEndpoint}`;

  let responsePromise: Promise<Response> | null = null;
  const prefetched = typeof window !== 'undefined' ? (window as any).__CDH_BOOT_PREFETCH__ : null;
  if (
    prefetched &&
    (!options.method || options.method === 'GET') &&
    prefetched.url === url
  ) {
    delete (window as any).__CDH_BOOT_PREFETCH__;
    responsePromise = prefetched.promise;
  }

  const response = await (responsePromise ??
    fetch(url, {
      ...options,
      headers,
    }));

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    if (
      response.status === 401 &&
      !cleanEndpoint.startsWith('/auth/login') &&
      !cleanEndpoint.startsWith('/auth/me')
    ) {
      localStorage.removeItem('kanban_token');
      unauthorizedHandler?.();
    }
    const errorMsg = data.error || data.message || `Erreur serveur (${response.status}).`;
    const err = new Error(errorMsg) as Error & { status?: number };
    err.status = response.status;
    throw err;
  }

  return data;
}

export const api = {

  // Bootstrap (1 requête au chargement initial, paginée)
  async bootstrap(params?: QueryParamsInput, signal?: AbortSignal) {
    const query = buildQueryString(params);
    return request<{
      success: boolean;
      authenticated: boolean;
      user: User | null;
      users: User[];
      properties?: Property[];
      sprints?: Sprint[];
      sprint_details?: SprintDetailsPayload | null;
      ai_similarity_available?: boolean;
    }>(`/bootstrap${query}`, { signal });
  },

  // Auth
  async login(userIdOrEmail: number | string, password: string) {
    const body: Record<string, any> = { password };
    if (typeof userIdOrEmail === 'number') {
      body.user_id = userIdOrEmail;
    } else {
      body.email = userIdOrEmail;
    }

    const res = await request<{ success: boolean; token: string; user: User }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify(body)
    });

    if (res.token) {
      localStorage.setItem('kanban_token', res.token);
    }
    return res;
  },

  async getMe() {
    return request<{ success: boolean; user: User }>('/auth/me');
  },

  async logout() {
    try {
      await request('/auth/logout', { method: 'POST' });
    } finally {
      localStorage.removeItem('kanban_token');
    }
  },

  // Users & Properties
  async getUsers() {
    return request<{ success: boolean; users: User[] }>('/users');
  },

  async createUser(data: { name: string; email: string; password?: string; role: string; avatar_color?: string; initials?: string }) {
    return request<{ success: boolean; message: string; user: User }>('/users', {
      method: 'POST',
      body: JSON.stringify(data)
    });
  },

  async updateUser(id: number, data: { name?: string; email?: string; password?: string; role?: string; avatar_color?: string; initials?: string }) {
    return request<{ success: boolean; message: string; user: User }>(`/users/${id}`, {
      method: 'PUT',
      body: JSON.stringify(data)
    });
  },

  async deleteUser(id: number) {
    return request<{ success: boolean; message: string }>(`/users/${id}`, {
      method: 'DELETE'
    });
  },

  async getProperties(includeInactive: boolean = false) {
    const query = includeInactive ? '?include_inactive=1' : '';
    return request<{ success: boolean; properties: Property[] }>(`/properties${query}`);
  },

  async createProperty(data: { name: string; code?: string; color?: string }) {
    return request<{ success: boolean; message: string; property: Property }>('/properties', {
      method: 'POST',
      body: JSON.stringify(data)
    });
  },

  async updateProperty(id: number, data: { name?: string; code?: string; color?: string }) {
    return request<{ success: boolean; message: string; property: Property }>(`/properties/${id}`, {
      method: 'PUT',
      body: JSON.stringify(data)
    });
  },

  async getPropertyPendingTasks(id: number) {
    return request<{
      success: boolean;
      active_sprint: { id: number; name: string; number: number } | null;
      tasks: { id: number; title: string; status: string }[];
    }>(`/properties/${id}/pending-tasks`);
  },

  async deactivateProperty(id: number, pendingAction?: 'detach' | 'delete') {
    return request<{ success: boolean; message: string; property: Property; resolved_count: number }>(
      `/properties/${id}/deactivate`,
      {
        method: 'POST',
        body: JSON.stringify(pendingAction ? { pending_action: pendingAction } : {})
      }
    );
  },

  async reactivateProperty(id: number) {
    return request<{ success: boolean; message: string; property: Property }>(
      `/properties/${id}/reactivate`,
      { method: 'POST' }
    );
  },

  async reorderProperties(orderedPropertyIds: number[]) {
    return request<{ success: boolean; message: string; properties: Property[] }>(
      '/properties/reorder',
      {
        method: 'PATCH',
        body: JSON.stringify({ ordered_property_ids: orderedPropertyIds })
      }
    );
  },

  // Sprints
  async getSprints() {
    return request<{ success: boolean; sprints: Sprint[] }>('/sprints');
  },

  async getSprintDetails(id: number, params?: QueryParamsInput, signal?: AbortSignal) {
    const query = buildQueryString(params);
    return request<{ success: boolean } & SprintDetailsPayload>(`/sprints/${id}${query}`, { signal });
  },

  async getSprintSummary(id: number, signal?: AbortSignal) {
    return request<{
      success: boolean;
      sprint_id: number;
      is_read_only: boolean;
      meeting_summary: SprintMeetingSummary;
    }>(`/sprints/${id}/summary`, { signal });
  },

  // Paginated list endpoints
  async getTasks<T extends TasksApiResponse = TasksApiResponse>(
    params: QueryParamsInput,
    signal?: AbortSignal
  ): Promise<T> {
    const query = buildQueryString(params);
    return request<T>(`/tasks${query}`, { signal });
  },

  async getQuestions(params: QueryParamsInput, signal?: AbortSignal) {
    const query = buildQueryString(params);
    return request<PaginatedQuestionsResponse>(`/questions${query}`, { signal });
  },

  async closeSprint(id: number, nextName?: string, notes?: string) {
    return request<{
      success: boolean;
      message: string;
      new_sprint_id: number;
      stats: {
        tasks_rolled_over: number;
        subtasks_rolled_over: number;
        meeting_tasks_activated?: number;
        soft_deleted_purged?: number;
      };
    }>(`/sprints/${id}/close`, {
      method: 'POST',
      body: JSON.stringify({ next_name: nextName, notes })
    });
  },

  async reopenSprint(id: number) {
    return request<{
      success: boolean;
      message: string;
      sprint_id: number;
    }>(`/sprints/${id}/reopen`, {
      method: 'POST'
    });
  },

  async updateSprint(id: number, data: Partial<Sprint>) {
    return request<{
      success: boolean;
      message: string;
    }>(`/sprints/${id}`, {
      method: 'PUT',
      body: JSON.stringify(data)
    });
  },

  async deleteSprint(id: number) {
    return request<{
      success: boolean;
      message: string;
    }>(`/sprints/${id}`, {
      method: 'DELETE'
    });
  },

  // Tasks
  async createTask(data: Partial<Task> & {
    sprint_id: number;
    assigned_to_ids?: number[];
    property_ids?: (number | null)[];
    created_from?: 'tasks' | 'meeting' | 'meeting_pending';
    pending_for_next_sprint?: boolean;
    subtasks?: any[];
  }) {
    return request<{
      success: boolean;
      task_id: number;
      task_ids?: number[];
      tasks?: Task[];
      created_count?: number;
      pending_for_next_sprint?: boolean;
      status?: string;
      message: string;
    }>('/tasks', {
      method: 'POST',
      body: JSON.stringify(data)
    });
  },

  async updateTask(id: number, data: Partial<Task> & { assigned_to_ids?: number[]; subtasks?: any[] }) {
    return request<{ success: boolean; message: string; task?: Task; data?: Task }>(`/tasks/${id}`, {
      method: 'PUT',
      body: JSON.stringify(data)
    });
  },

  async reorderTasks(data: {
    sprint_id: number;
    task_id: number;
    status?: Task['status'];
    property_id?: number | null;
    ordered_task_ids: number[];
  }) {
    return request<{ success: boolean; message: string }>('/tasks/reorder', {
      method: 'PATCH',
      body: JSON.stringify(data)
    });
  },

  async updateTaskStatus(id: number, status: Task['status'], sprintId?: number) {
    return request<{ success: boolean }>(`/tasks/${id}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status, sprint_id: sprintId })
    });
  },

  async toggleTaskStar(id: number, sprintId?: number) {
    return request<{ success: boolean; task_id: number; is_starred: boolean; message: string }>(`/tasks/${id}/star`, {
      method: 'PATCH',
      body: JSON.stringify({ sprint_id: sprintId })
    });
  },

  async deleteTask(id: number, sprintId?: number) {
    const query = sprintId ? `?sprint_id=${sprintId}` : '';
    return request<{
      success: boolean;
      soft_deleted?: boolean;
      task?: Task;
      message?: string;
    }>(`/tasks/${id}${query}`, {
      method: 'DELETE'
    });
  },

  async restoreTask(id: number, sprintId?: number) {
    return request<{ success: boolean; task?: Task; data?: Task; message: string }>(`/tasks/${id}/restore`, {
      method: 'POST',
      body: JSON.stringify({ sprint_id: sprintId })
    });
  },

  async requeueDeletedTask(id: number, assignedToOrIds: number | number[] | null, sprintId?: number) {
    const ids = Array.isArray(assignedToOrIds)
      ? assignedToOrIds
      : assignedToOrIds != null
      ? [assignedToOrIds]
      : [];
    return request<{ success: boolean; task?: Task; data?: Task; message: string }>(`/tasks/${id}/requeue`, {
      method: 'POST',
      body: JSON.stringify({
        assigned_to: ids[0] ?? null,
        assigned_to_ids: ids,
        sprint_id: sprintId,
      })
    });
  },

  // Subtasks
  async addSubtask(taskId: number, title: string, parentId?: number | null, sprintId?: number) {
    return request<{ success: boolean; subtask_id: number; subtask?: any; subtasks?: any[] }>(`/tasks/${taskId}/subtasks`, {
      method: 'POST',
      body: JSON.stringify({ title, parent_id: parentId || null, sprint_id: sprintId })
    });
  },

  async toggleSubtask(subtaskId: number, sprintId?: number) {
    return request<{ success: boolean; is_done: number }>(`/subtasks/${subtaskId}/toggle`, {
      method: 'PATCH',
      body: JSON.stringify({ sprint_id: sprintId })
    });
  },

  // Questions
  async findSimilarQuestions(
    data: {
      query: string;
      details?: string;
      mode?: QuestionSimilarityMode;
      exclude_id?: number;
      limit?: number;
    },
    signal?: AbortSignal
  ) {
    return request<SimilarQuestionsResponse>('/questions/similar', {
      method: 'POST',
      body: JSON.stringify(data),
      signal,
    });
  },

  async createQuestion(data: { sprint_id: number; title: string; details?: string; user_id?: number }) {
    return request<{ success: boolean; question_id: number; question?: Question; message?: string }>(`/questions`, {
      method: 'POST',
      body: JSON.stringify(data)
    });
  },

  async updateQuestion(id: number, data: Partial<Pick<Question, 'title' | 'details' | 'user_id'>>) {
    return request<{ success: boolean; question?: Question }>(`/questions/${id}`, {
      method: 'PUT',
      body: JSON.stringify(data)
    });
  },

  async deleteQuestion(id: number) {
    return request<{ success: boolean }>(`/questions/${id}`, {
      method: 'DELETE'
    });
  },

  // Questions collaborative answers
  async addQuestionAnswer(questionId: number, content: string) {
    return request<{ success: boolean; answer: QuestionAnswer; message: string }>(`/questions/${questionId}/answers`, {
      method: 'POST',
      body: JSON.stringify({ content })
    });
  },

  async updateQuestionAnswer(answerId: number, content: string) {
    return request<{ success: boolean; content: string; message: string }>(`/answers/${answerId}`, {
      method: 'PUT',
      body: JSON.stringify({ content })
    });
  },

  async deleteQuestionAnswer(answerId: number) {
    return request<{ success: boolean; message: string }>(`/answers/${answerId}`, {
      method: 'DELETE'
    });
  },

  // Questions definitive decision (in meeting)
  async setQuestionDecision(questionId: number, finalAnswer: string) {
    return request<{
      success: boolean;
      message: string;
      final_answer: string | null;
    }>(`/questions/${questionId}/decision`, {
      method: 'POST',
      body: JSON.stringify({ final_answer: finalAnswer })
    });
  },

  // Profil personnel (avatar)
  async uploadMyAvatar(imageBlob: Blob, filename = 'avatar.webp') {
    const formData = new FormData();
    formData.append('avatar', imageBlob, filename);
    return request<{
      success: boolean;
      message: string;
      user: User;
      avatar_url: string;
    }>('/users/me/avatar', {
      method: 'POST',
      body: formData,
    });
  },

  async deleteMyAvatar() {
    return request<{
      success: boolean;
      message: string;
      user: User;
    }>('/users/me/avatar', {
      method: 'DELETE',
    });
  },

  async updateMyPreferences(data: { sound_enabled?: boolean; sound_volume?: number }) {
    return request<{
      success: boolean;
      message: string;
      user: User;
    }>('/users/me/preferences', {
      method: 'PATCH',
      body: JSON.stringify(data),
    });
  },

  // Assistant vocal IA (mode texte temps réel ultra-rapide ou audio compressé)
  async createVoiceDraft(
    payload:
      | {
          transcriptText: string;
          contextTab: 'tasks' | 'questions' | 'meeting';
          sprintId?: number | null;
        }
      | {
          audioBlob: Blob;
          mimeType: string;
          contextTab: 'tasks' | 'questions' | 'meeting';
          sprintId?: number | null;
        },
    signal?: AbortSignal
  ) {
    const now = new Date();
    const yyyy = now.getFullYear();
    const mm = String(now.getMonth() + 1).padStart(2, '0');
    const dd = String(now.getDate()).padStart(2, '0');
    const clientDate = `${yyyy}-${mm}-${dd}`;
    const weekdays = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
    const clientWeekday = weekdays[now.getDay()] || '';

    if ('transcriptText' in payload) {
      return request<VoiceDraftResponse>('/ai/voice-draft', {
        method: 'POST',
        body: JSON.stringify({
          transcript_text: payload.transcriptText,
          context_tab: payload.contextTab,
          sprint_id: payload.sprintId || undefined,
          client_date: clientDate,
          client_weekday: clientWeekday,
        }),
        signal,
      });
    }

    const ext = payload.mimeType.includes('mp4')
      ? 'm4a'
      : payload.mimeType.includes('aac')
      ? 'aac'
      : payload.mimeType.includes('ogg')
      ? 'ogg'
      : 'webm';

    const formData = new FormData();
    formData.append('audio', payload.audioBlob, `voice-memo.${ext}`);
    formData.append('mime_type', payload.mimeType);
    formData.append('context_tab', payload.contextTab);
    if (payload.sprintId) {
      formData.append('sprint_id', String(payload.sprintId));
    }
    formData.append('client_date', clientDate);
    formData.append('client_weekday', clientWeekday);

    return request<VoiceDraftResponse>('/ai/voice-draft', {
      method: 'POST',
      body: formData,
      signal,
    });
  }
};
