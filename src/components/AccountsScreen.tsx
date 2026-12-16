import { useState, type FormEvent } from 'react';
import type { AccountProfile, AccountRole, SubjectDefinition } from '../types';
import { AsciiBoxBottom, AsciiBoxTop } from './AsciiBox';
import { AsciiInput } from './AsciiField';
import { PWAInstallButton } from './PWAInstallButton';

interface AccountsScreenProps {
  initialized: boolean;
  currentAccount: AccountProfile | null;
  accounts: AccountProfile[];
  catalogSubjects?: SubjectDefinition[];
  onRegister: (payload: {
    name: string;
    password: string;
    confirmPassword: string;
    role?: AccountRole;
    assignedSubjectIds?: string[];
  }) => Promise<void>;
  onLogin: (payload: { accountId: string; password: string }) => Promise<void>;
  onLogout: () => Promise<void>;
  onRequestDeleteAccount: (account: AccountProfile) => void;
  onOpenCourseStudio?: () => void;
  onOpenTheme?: () => void;
  onOpenSync?: () => void;
  onSyncNow?: () => void;
  syncing?: boolean;
  cloudEmail?: string | null;
  onDisconnectCloud?: () => void;
  onContinue?: () => void;
}

export function AccountsScreen({
  initialized,
  currentAccount,
  accounts,
  catalogSubjects = [],
  onRegister,
  onLogin,
  onLogout,
  onRequestDeleteAccount,
  onOpenCourseStudio,
  onOpenTheme,
  onOpenSync,
  onSyncNow,
  syncing,
  cloudEmail,
  onDisconnectCloud,
  onContinue,
}: AccountsScreenProps) {
  const [selectedLoginId, setSelectedLoginId] = useState<string>(() => accounts[0]?.id || '');
  const [loginPassword, setLoginPassword] = useState('');
  const [loginError, setLoginError] = useState<string | null>(null);
  const [loginBusy, setLoginBusy] = useState(false);

  const [showCreateForm, setShowCreateForm] = useState<boolean>(!initialized);
  const [newName, setNewName] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [newRole, setNewRole] = useState<AccountRole>('user');
  const [newAssignedIds, setNewAssignedIds] = useState<string[] | null>(null);
  const [regError, setRegError] = useState<string | null>(null);
  const [regBusy, setRegBusy] = useState(false);

  const isAdmin = currentAccount?.role === 'admin';
  const canCreateUser = !initialized || isAdmin;
  const adminCount = accounts.filter((a) => a.role === 'admin').length;
  const effectiveLoginId =
    accounts.some((a) => a.id === selectedLoginId) ? selectedLoginId : accounts[0]?.id || '';
  const effectiveAssignedIds =
    newAssignedIds !== null ? newAssignedIds : catalogSubjects.map((s) => s.id);

  const toggleNewAssigned = (subjectId: string) => {
    setNewAssignedIds((prev) => {
      const base = prev !== null ? prev : catalogSubjects.map((s) => s.id);
      return base.includes(subjectId)
        ? base.filter((id) => id !== subjectId)
        : [...base, subjectId];
    });
  };

  const submitLogin = async () => {
    if (!effectiveLoginId || !loginPassword || loginBusy) return;
    setLoginBusy(true);
    setLoginError(null);
    try {
      await onLogin({ accountId: effectiveLoginId, password: loginPassword });
      setLoginPassword('');
    } catch (err) {
      setLoginError(err instanceof Error ? err.message : 'Ошибка входа');
    } finally {
      setLoginBusy(false);
    }
  };

  const handleLoginSubmit = async (e: FormEvent) => {
    e.preventDefault();
    await submitLogin();
  };

  const passwordsMismatch =
    confirmPassword.length > 0 && newPassword !== confirmPassword;
  const passwordsMatch =
    newPassword.length >= 3 && confirmPassword.length > 0 && newPassword === confirmPassword;

  const submitRegister = async () => {
    if (!newName.trim() || !newPassword || regBusy) return;
    if (newPassword.length < 3) {
      setRegError('Пароль должен содержать минимум 3 символа.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setRegError('Пароли не совпадают.');
      return;
    }
    setRegBusy(true);
    setRegError(null);
    try {
      await onRegister({
        name: newName.trim(),
        password: newPassword,
        confirmPassword,
        role: isAdmin ? newRole : 'user',
        assignedSubjectIds:
          isAdmin && initialized && catalogSubjects.length > 0
            ? effectiveAssignedIds
            : undefined,
      });
      setNewName('');
      setNewPassword('');
      setConfirmPassword('');
      setNewAssignedIds(null);
      setShowCreateForm(false);
    } catch (err) {
      setRegError(err instanceof Error ? err.message : 'Ошибка регистрации');
    } finally {
      setRegBusy(false);
    }
  };

  const handleRegisterSubmit = async (e: FormEvent) => {
    e.preventDefault();
    await submitRegister();
  };

  return (
    <div className="space-y-5 font-mono text-xs sm:text-[13px] leading-relaxed">
      {currentAccount && onContinue && (
        <div className="flex items-center justify-between text-xs">
          <button
            type="button"
            onClick={onContinue}
            className="text-cyan-400 hover:bg-cyan-400 hover:text-black px-1.5 py-0.5 cursor-pointer"
          >
            &lt;- Перейти к предметам
          </button>
        </div>
      )}

      <div className="space-y-2.5">
        <AsciiBoxTop
          title={initialized ? 'ЛИЧНЫЙ КАБИНЕТ' : 'СОЗДАНИЕ АДМИНИСТРАТОРА'}
          tone="cyan"
          variant="double"
        />

        <div className="space-y-2.5">
          {cloudEmail && (
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
              <span>
                Облачная БД Firestore: <span className="text-cyan-300">{cloudEmail}</span>
              </span>
              {onDisconnectCloud && (
                <button
                  type="button"
                  onClick={onDisconnectCloud}
                  className="text-slate-400 hover:bg-rose-400 hover:text-black px-1.5 py-0.5 cursor-pointer"
                >
                  [ Отключить Google БД ]
                </button>
              )}
            </div>
          )}

          {!initialized ? (
            <p className="text-slate-300">
              Создайте первую учётную запись, чтобы хранить в облачной базе курсы, курсовые проекты, цвета оформления и личный прогресс учеников. Первая учётная запись получает права администратора.
            </p>
          ) : currentAccount ? (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-1">
                <div>
                  Вы вошли как:{' '}
                  <span className="text-emerald-400 font-bold">{currentAccount.name}</span>{' '}
                  <span className="text-cyan-300">
                    [{isAdmin ? 'Админ' : 'Пользователь'}]
                  </span>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {onSyncNow && (
                  <button
                    type="button"
                    disabled={syncing}
                    onClick={onSyncNow}
                    className="bg-emerald-400 text-black font-bold px-2 py-0.5 hover:bg-emerald-300 disabled:opacity-40 cursor-pointer"
                  >
                    {syncing ? '[ Синхронизация... ]' : '[ Синхронизировать с БД ]'}
                  </button>
                )}
                {onOpenSync && (
                  <button
                    type="button"
                    onClick={onOpenSync}
                    className="bg-cyan-400 text-black font-bold px-2 py-0.5 hover:bg-cyan-300 cursor-pointer"
                  >
                    [ Оффлайн и синхронизация ]
                  </button>
                )}
                <PWAInstallButton />
                {onOpenTheme && (
                  <button
                    type="button"
                    onClick={onOpenTheme}
                    className="bg-amber-300 text-black font-bold px-2 py-0.5 hover:bg-amber-400 cursor-pointer"
                  >
                    [ Цвета оформления ]
                  </button>
                )}
                {isAdmin && onOpenCourseStudio && (
                  <button
                    type="button"
                    onClick={onOpenCourseStudio}
                    className="bg-purple-400 text-black font-bold px-2 py-0.5 hover:bg-purple-300 cursor-pointer"
                  >
                    [ Доработка курсов ]
                  </button>
                )}
                {onContinue && (
                  <button
                    type="button"
                    data-nav-autofocus="true"
                    onClick={onContinue}
                    className="bg-emerald-400 text-black font-bold px-2 py-0.5 hover:bg-emerald-300 cursor-pointer"
                  >
                    [ Открыть предметы ]
                  </button>
                )}
                <button
                  type="button"
                  onClick={onLogout}
                  className="text-slate-300 px-2 py-0.5 hover:bg-slate-200 hover:text-black cursor-pointer"
                >
                  [ Выйти ]
                </button>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-slate-300">
                Выберите свою учётную запись и введите пароль для входа.
              </p>
              {onOpenSync && (
                <button
                  type="button"
                  onClick={onOpenSync}
                  className="text-cyan-400 hover:bg-cyan-400 hover:text-black font-bold px-2 py-0.5 cursor-pointer"
                >
                  [ Синхронизация и офлайн-БД ]
                </button>
              )}
            </div>
          )}
        </div>

        <AsciiBoxBottom tone="cyan" variant="double" />
      </div>

      {initialized && accounts.length > 0 && (
        <div className="space-y-3">
          <div className="space-y-1">
            <AsciiBoxTop title="Пользователи" tone="cyan" variant="single" />

            {accounts.map((acc, idx) => {
              const isCurrent = currentAccount?.id === acc.id;
              const isSelectedForLogin = effectiveLoginId === acc.id;
              const canAdminDelete =
                isAdmin && !(acc.role === 'admin' && adminCount <= 1);

              return (
                <div key={acc.id} className="flex items-stretch bg-black">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedLoginId(acc.id);
                      setLoginError(null);
                    }}
                    className={`flex-1 min-w-0 text-left px-2 py-1 flex items-center justify-between gap-2 cursor-pointer ${
                      isSelectedForLogin && !isCurrent
                        ? 'bg-cyan-400 text-black font-bold'
                        : isCurrent
                          ? 'bg-emerald-950/35 text-emerald-300 font-bold'
                          : 'bg-black text-slate-200 hover:bg-[#0c141d]'
                    }`}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <span className="shrink-0">
                        {isCurrent ? '[*]' : isSelectedForLogin ? '[>]' : '[ ]'}
                      </span>
                      <span className="tabular-nums opacity-80">{idx + 1}.</span>
                      <span className="truncate">{acc.name}</span>
                      {isCurrent && <span className="text-[11px] shrink-0">[текущая]</span>}
                    </span>
                    <span className="flex items-center gap-1.5 shrink-0 text-[11px]">
                      {Array.isArray(acc.assignedSubjectIds) && (
                        <span>[курсов: {acc.assignedSubjectIds.length}]</span>
                      )}
                      <span>[{acc.role === 'admin' ? 'Админ' : 'Пользователь'}]</span>
                    </span>
                  </button>

                  {isAdmin && (
                    <button
                      type="button"
                      disabled={!canAdminDelete}
                      title={
                        canAdminDelete
                          ? 'Удалить учётную запись (требуется пароль админа)'
                          : 'Нельзя удалить единственного администратора'
                      }
                      onClick={() => onRequestDeleteAccount(acc)}
                      className="px-2 text-xs text-slate-500 hover:text-rose-400 disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer shrink-0"
                    >
                      [x]
                    </button>
                  )}
                </div>
              );
            })}

            <AsciiBoxBottom tone="cyan" variant="single" />
          </div>

          {effectiveLoginId && effectiveLoginId !== currentAccount?.id && (
            <div className="space-y-2">
              <AsciiBoxTop
                title={`Вход: ${accounts.find((a) => a.id === effectiveLoginId)?.name || ''}`}
                tone="emerald"
                variant="single"
              />
              <form onSubmit={handleLoginSubmit} className="space-y-2">
                <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                  <AsciiInput
                    type="password"
                    value={loginPassword}
                    disabled={loginBusy}
                    onChange={setLoginPassword}
                    onSubmit={() => void submitLogin()}
                    autoFocusNav={!currentAccount}
                    placeholder="Введите пароль..."
                    autoComplete="current-password"
                    tone="emerald"
                    prefix=">"
                  />
                  <button
                    type="submit"
                    disabled={loginBusy || !loginPassword}
                    className="bg-emerald-400 text-black font-bold px-2.5 py-1 hover:bg-emerald-300 disabled:opacity-40 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    [ {loginBusy ? 'Вход...' : 'Войти'} ]
                  </button>
                </div>
                {loginError && <div className="text-rose-400">[!] {loginError}</div>}
              </form>
              <AsciiBoxBottom tone="emerald" variant="single" />
            </div>
          )}
        </div>
      )}

      {canCreateUser && (
        initialized && !showCreateForm ? (
          <div>
            <button
              type="button"
              onClick={() => {
                setShowCreateForm(true);
                setRegError(null);
                setNewPassword('');
                setConfirmPassword('');
              }}
              className="bg-purple-400 text-black font-bold px-2.5 py-1 hover:bg-purple-300 cursor-pointer"
            >
              [ + Добавить пользователя ]
            </button>
          </div>
        ) : (
          <div className="space-y-2.5">
            <AsciiBoxTop title="Добавить пользователя" tone="purple" variant="single" />
            <form onSubmit={handleRegisterSubmit} className="space-y-2.5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1 sm:col-span-2">
                  <div className="text-slate-400">Имя учётной записи:</div>
                  <AsciiInput
                    value={newName}
                    disabled={regBusy}
                    onChange={setNewName}
                    autoFocusNav={!initialized}
                    placeholder="Например: Артём"
                    tone="purple"
                    prefix=">"
                  />
                </div>
                <div className="space-y-1">
                  <div className="text-slate-400">Пароль (для входа и удаления):</div>
                  <AsciiInput
                    type="password"
                    value={newPassword}
                    disabled={regBusy}
                    onChange={(val) => {
                      setNewPassword(val);
                      if (regError) setRegError(null);
                    }}
                    placeholder="Минимум 3 символа"
                    autoComplete="new-password"
                    tone="purple"
                    prefix=">"
                  />
                </div>
                <div className="space-y-1">
                  <div className="text-slate-400">Подтверждение пароля:</div>
                  <AsciiInput
                    type="password"
                    value={confirmPassword}
                    disabled={regBusy}
                    onChange={(val) => {
                      setConfirmPassword(val);
                      if (regError) setRegError(null);
                    }}
                    onSubmit={() => void submitRegister()}
                    placeholder="Повторите пароль"
                    autoComplete="new-password"
                    tone="purple"
                    prefix=">"
                  />
                </div>
              </div>

              {passwordsMismatch && (
                <div className="text-rose-400">[!] Пароли не совпадают.</div>
              )}
              {passwordsMatch && (
                <div className="text-emerald-400">[OK] Пароли совпадают.</div>
              )}

              {isAdmin && (
                <div className="flex flex-wrap items-center gap-3">
                  <span className="text-slate-400">Роль:</span>
                  <button
                    type="button"
                    onClick={() => setNewRole('user')}
                    className={`px-1.5 py-0.5 cursor-pointer ${
                      newRole === 'user'
                        ? 'bg-purple-400 text-black font-bold'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {newRole === 'user' ? '(o) ' : '( ) '}Пользователь
                  </button>
                  <button
                    type="button"
                    onClick={() => setNewRole('admin')}
                    className={`px-1.5 py-0.5 cursor-pointer ${
                      newRole === 'admin'
                        ? 'bg-emerald-400 text-black font-bold'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {newRole === 'admin' ? '(o) ' : '( ) '}Админ
                  </button>
                </div>
              )}

              {isAdmin && initialized && catalogSubjects.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-slate-400">Назначенные курсы для пользователя:</div>
                  <div className="flex flex-wrap gap-1.5">
                    {catalogSubjects.map((subj) => {
                      const checked = effectiveAssignedIds.includes(subj.id);
                      return (
                        <button
                          key={subj.id}
                          type="button"
                          onClick={() => toggleNewAssigned(subj.id)}
                          className={`px-1.5 py-0.5 text-xs cursor-pointer ${
                            checked
                              ? 'bg-cyan-400 text-black font-bold'
                              : 'bg-[#070b10] text-slate-400 hover:text-slate-200'
                          }`}
                        >
                          {checked ? '[X] ' : '[ ] '}
                          [{subj.tag}] {subj.name}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {regError && <div className="text-rose-400">[!] {regError}</div>}

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="submit"
                  disabled={
                    regBusy ||
                    newName.trim().length < 2 ||
                    newPassword.length < 3 ||
                    newPassword !== confirmPassword
                  }
                  className="bg-purple-400 text-black font-bold px-2.5 py-1 hover:bg-purple-300 disabled:opacity-40 cursor-pointer"
                >
                  [ {regBusy ? 'Создание...' : 'Создать учётку и войти'} ]
                </button>
                {initialized && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowCreateForm(false);
                      setNewPassword('');
                      setConfirmPassword('');
                      setRegError(null);
                    }}
                    className="text-slate-400 px-2 py-1 hover:bg-slate-200 hover:text-black cursor-pointer"
                  >
                    [ Отмена ]
                  </button>
                )}
              </div>
            </form>
            <AsciiBoxBottom tone="purple" variant="single" />
          </div>
        )
      )}
    </div>
  );
}
