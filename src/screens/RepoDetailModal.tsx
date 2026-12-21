import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Modal,
  TouchableOpacity,
  ScrollView,
  ActivityIndicator,
  Share,
  Linking,
  FlatList,
  TextInput,
  BackHandler,
  Platform,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { ThemePalette, Spacing } from '../constants/theme';
import { useTheme } from '../context/ThemeContext';
import {
  GitHubRepo,
  GitHubFileItem,
  GitHubCommit,
  GitHubIssue,
  GitHubPullRequest,
  GitHubWorkflowRun,
  GitHubBranch,
  GitHubRelease,
  GitHubContributor,
  GitHubIssueComment,
} from '../types/github';
import { GitHubApiService } from '../services/GitHubApiService';
import { AccountService } from '../services/AccountService';
import { ApkInstaller } from '../../modules/apk-installer';
import { CacheService, CacheKeys } from '../services/CacheService';
import { formatLocalDateTime, formatRepoTimestamp } from '../utils/date';
import { PaginationControl } from '../components/PaginationControl';
import { ThemedDialog, DialogButton } from '../components/ThemedDialog';
import { useCustomization } from '../context/CustomizationContext';
import { MarkdownWebView } from '../components/MarkdownWebView';
import { CodeEditorWebView } from '../components/CodeEditorWebView';

interface RepoDetailModalProps {
  visible: boolean;
  repo: GitHubRepo | null;
  onClose: () => void;
  onRepoDeleted?: (deletedRepoId: number) => void;
}

type RepoTab =
  | 'readme'
  | 'code'
  | 'commits'
  | 'issues'
  | 'actions'
  | 'releases'
  | 'insights';

const LANGUAGE_COLORS: Record<string, string> = {
  TypeScript: '#3178C6',
  JavaScript: '#F7DF1E',
  Python: '#3572A5',
  Rust: '#DEA584',
  Go: '#00ADD8',
  Java: '#B07219',
  'C++': '#F34B7D',
  C: '#555555',
  'C#': '#178600',
  Ruby: '#701516',
  PHP: '#4F5D95',
  HTML: '#E34C26',
  CSS: '#563D7C',
  Shell: '#89E051',
  Swift: '#F05138',
  Kotlin: '#A97BFF',
  Dart: '#00B4AB',
};

const COMMITS_PAGE_SIZE = 30;
const ISSUES_PAGE_SIZE = 30;
const RUNS_PAGE_SIZE = 20;
const RELEASES_PAGE_SIZE = 20;

export const RepoDetailModal: React.FC<RepoDetailModalProps> = ({
  visible,
  repo,
  onClose,
  onRepoDeleted,
}) => {
  const { colors } = useTheme();
  const { settings } = useCustomization();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const [activeTab, setActiveTab] = useState<RepoTab>(settings.defaultRepoDetailTab || 'readme');
  const [loading, setLoading] = useState(false);

  // App-themed Dialog state
  const [dialogConfig, setDialogConfig] = useState<{
    visible: boolean;
    title: string;
    message?: string;
    icon?: string;
    type?: 'info' | 'success' | 'warning' | 'danger';
    buttons?: DialogButton[];
  }>({
    visible: false,
    title: '',
  });

  const showDialog = (config: {
    title: string;
    message?: string;
    icon?: string;
    type?: 'info' | 'success' | 'warning' | 'danger';
    buttons?: DialogButton[];
  }) => {
    setDialogConfig({
      visible: true,
      ...config,
    });
  };

  const hideDialog = () => {
    setDialogConfig((prev) => ({ ...prev, visible: false }));
  };

  // GitHub-style safety modal state for repo deletion
  const [safetyModalVisible, setSafetyModalVisible] = useState(false);
  const [deleteInputText, setDeleteInputText] = useState('');
  const [isDeletingRepo, setIsDeletingRepo] = useState(false);

  const isSafetyMatched = Boolean(
    repo &&
      deleteInputText.trim().toLowerCase() === repo.full_name.toLowerCase()
  );

  const handleOpenSafetyModal = () => {
    setDeleteInputText('');
    setSafetyModalVisible(true);
  };

  const handleExecuteDelete = async () => {
    if (!repo || !isSafetyMatched) return;
    setIsDeletingRepo(true);
    const [owner, name] = getRepoOwnerAndName();
    const res = await GitHubApiService.deleteRepo(owner, name);
    setIsDeletingRepo(false);
    setSafetyModalVisible(false);

    if (res.success) {
      showDialog({
        title: 'Repository Deleted',
        message: `"${repo.full_name}" was permanently deleted from GitHub.`,
        icon: '✅',
        type: 'success',
        buttons: [
          {
            text: 'Done',
            style: 'success',
            onPress: () => {
              hideDialog();
              onClose();
              onRepoDeleted?.(repo.id);
            },
          },
        ],
      });
    } else {
      showDialog({
        title: 'Deletion Failed',
        message:
          res.error ||
          'Could not delete repository. Verify that your Personal Access Token has the "delete_repo" scope enabled.',
        icon: '⚠️',
        type: 'danger',
        buttons: [{ text: 'Dismiss', style: 'primary', onPress: hideDialog }],
      });
    }
  };

  const currentUser = GitHubApiService.getCachedUser();
  const isOwner =
    Boolean(repo && currentUser && currentUser.login === repo.owner.login);

  const handlePromptDelete = () => {
    if (!repo) return;
    showDialog({
      title: 'Delete Repository',
      message: `Are you sure you want to permanently delete "${repo.full_name}"? This action cannot be undone and will delete all files, commits, branches, issues, and pull requests.`,
      icon: '🗑️',
      type: 'danger',
      buttons: [
        { text: 'Cancel', style: 'cancel', onPress: hideDialog },
        {
          text: 'Delete Repo',
          style: 'destructive',
          onPress: async () => {
            const [owner, name] = getRepoOwnerAndName();
            showDialog({
              title: 'Deleting...',
              message: `Deleting ${repo.full_name} from GitHub...`,
              icon: '⏳',
              type: 'info',
              buttons: [],
            });
            const res = await GitHubApiService.deleteRepo(owner, name);
            if (res.success) {
              showDialog({
                title: 'Repository Deleted',
                message: `"${repo.full_name}" was permanently deleted from GitHub.`,
                icon: '✅',
                type: 'success',
                buttons: [
                  {
                    text: 'Done',
                    style: 'success',
                    onPress: () => {
                      hideDialog();
                      onClose();
                      onRepoDeleted?.(repo.id);
                    },
                  },
                ],
              });
            } else {
              showDialog({
                title: 'Deletion Failed',
                message:
                  res.error ||
                  'Could not delete repository. Verify that your Personal Access Token has the "delete_repo" scope enabled.',
                icon: '⚠️',
                type: 'danger',
                buttons: [{ text: 'Dismiss', style: 'primary', onPress: hideDialog }],
              });
            }
          },
        },
      ],
    });
  };

  // Branch switcher state
  const [selectedBranch, setSelectedBranch] = useState<string>('main');
  const [branches, setBranches] = useState<GitHubBranch[]>([]);
  const [branchModalVisible, setBranchModalVisible] = useState(false);

  // Star state
  const [isStarred, setIsStarred] = useState(false);
  const [starsCount, setStarsCount] = useState<number>(0);
  const [starLoading, setStarLoading] = useState(false);

  // Tab Data
  const [readmeContent, setReadmeContent] = useState<string>('');
  const [currentPath, setCurrentPath] = useState<string>('');
  const [fileTree, setFileTree] = useState<GitHubFileItem[]>([]);
  const [viewingFile, setViewingFile] = useState<GitHubFileItem | null>(null);
  const [fileContent, setFileContent] = useState<string>('');
  const [codeFilterQuery, setCodeFilterQuery] = useState<string>('');
  const [fileSearchQuery, setFileSearchQuery] = useState<string>('');

  // In-App Code Editor & Commit state
  const [isEditing, setIsEditing] = useState<boolean>(false);
  const [editContent, setEditContent] = useState<string>('');
  const [commitModalVisible, setCommitModalVisible] = useState<boolean>(false);
  const [commitMessage, setCommitMessage] = useState<string>('');
  const [commitDescription, setCommitDescription] = useState<string>('');
  const [isPushing, setIsPushing] = useState<boolean>(false);

  // Branch management state
  const [branchActionMode, setBranchActionMode] = useState<'list' | 'create' | 'delete' | 'rename' | 'merge' | 'pr'>('list');
  const [newBranchName, setNewBranchName] = useState('');
  const [renameBranchTarget, setRenameBranchTarget] = useState('');
  const [renameNewName, setRenameNewName] = useState('');
  const [deleteBranchTarget, setDeleteBranchTarget] = useState('');
  const [mergeBranchHead, setMergeBranchHead] = useState('');
  const [mergeBranchBase, setMergeBranchBase] = useState('');
  const [mergeCommitMsg, setMergeCommitMsg] = useState('');
  const [branchActionLoading, setBranchActionLoading] = useState(false);

  // PR creation state
  const [prModalVisible, setPrModalVisible] = useState(false);
  const [prTitle, setPrTitle] = useState('');
  const [prBody, setPrBody] = useState('');
  const [prHead, setPrHead] = useState('');
  const [prBase, setPrBase] = useState('');
  const [isPrCreating, setIsPrCreating] = useState(false);

  // New file state
  const [newFileModalVisible, setNewFileModalVisible] = useState(false);
  const [newFileName, setNewFileName] = useState('');
  const [newFileContent, setNewFileContent] = useState('');
  const [newFileCommitMsg, setNewFileCommitMsg] = useState('');
  const [isCreatingFile, setIsCreatingFile] = useState(false);

  // File History state
  const [showingFileHistory, setShowingFileHistory] = useState<boolean>(false);
  const [fileCommits, setFileCommits] = useState<GitHubCommit[]>([]);
  const [fileCommitsLoading, setFileCommitsLoading] = useState<boolean>(false);

  // File Deletion state
  const [deleteFileModalVisible, setDeleteFileModalVisible] = useState<boolean>(false);
  const [deleteFileMessage, setDeleteFileMessage] = useState<string>('');
  const [isDeletingFile, setIsDeletingFile] = useState<boolean>(false);

  const getRepoOwnerAndName = useCallback((): [string, string] => {
    if (!repo) return ['', ''];
    if (repo.full_name && repo.full_name.includes('/')) {
      const lastSlash = repo.full_name.lastIndexOf('/');
      const owner = repo.full_name.substring(0, lastSlash);
      const name = repo.full_name.substring(lastSlash + 1);
      return [owner, name];
    }
    return [repo.owner?.login || '', repo.name || ''];
  }, [repo]);

  const isBinaryFile = (item: GitHubFileItem | null, content?: string): boolean => {
    if (!item) return false;
    const binaryExts = [
      '.png', '.jpg', '.jpeg', '.gif', '.ico', '.webp', '.bmp', '.tiff',
      '.pdf', '.zip', '.tar', '.gz', '.7z', '.rar', '.bz2', '.xz',
      '.wasm', '.exe', '.bin', '.iso', '.apk', '.dylib', '.so', '.dll',
      '.woff', '.woff2', '.ttf', '.eot', '.otf',
      '.mp4', '.mov', '.avi', '.mkv', '.mp3', '.wav', '.ogg',
      '.jar', '.class', '.pyc', '.dex', '.o', '.a'
    ];
    const lowerName = (item.name || '').toLowerCase();
    if (binaryExts.some((ext) => lowerName.endsWith(ext))) {
      return true;
    }
    if (content) {
      const checkSlice = content.slice(0, 1024);
      if (checkSlice.includes('\0')) {
        return true;
      }
    }
    return false;
  };

  const filteredFileTree = useMemo(() => {
    if (!codeFilterQuery.trim()) return fileTree;
    const q = codeFilterQuery.toLowerCase();
    return fileTree.filter(
      (item) => item?.name && item.name.toLowerCase().includes(q)
    );
  }, [fileTree, codeFilterQuery]);

  // Commits with pagination
  const [commits, setCommits] = useState<GitHubCommit[]>([]);
  const [commitsPage, setCommitsPage] = useState(1);
  const [hasMoreCommits, setHasMoreCommits] = useState(true);
  const [loadingMoreCommits, setLoadingMoreCommits] = useState(false);
  const [selectedCommit, setSelectedCommit] = useState<GitHubCommit | null>(null);

  // Issues & PRs with pagination
  const [issues, setIssues] = useState<GitHubIssue[]>([]);
  const [prs, setPrs] = useState<GitHubPullRequest[]>([]);
  const [issuesPage, setIssuesPage] = useState(1);
  const [hasMoreIssues, setHasMoreIssues] = useState(true);
  const [loadingMoreIssues, setLoadingMoreIssues] = useState(false);
  const [issueFilter, setIssueFilter] = useState<'all' | 'open' | 'closed'>('open');

  // Actions CI with pagination
  const [workflowRuns, setWorkflowRuns] = useState<GitHubWorkflowRun[]>([]);
  const [runsPage, setRunsPage] = useState(1);
  const [hasMoreRuns, setHasMoreRuns] = useState(true);
  const [loadingMoreRuns, setLoadingMoreRuns] = useState(false);

  // Releases with pagination
  const [releases, setReleases] = useState<GitHubRelease[]>([]);
  const [releasesPage, setReleasesPage] = useState(1);
  const [hasMoreReleases, setHasMoreReleases] = useState(true);
  const [loadingMoreReleases, setLoadingMoreReleases] = useState(false);
  const [installingAssetId, setInstallingAssetId] = useState<number | null>(null);
  const [apkInstallProgress, setApkInstallProgress] = useState<number | null>(null);

  // In-place text expansion toggles
  const [expandedReleases, setExpandedReleases] = useState<Record<number, boolean>>({});
  const [expandedIssues, setExpandedIssues] = useState<Record<number, boolean>>({});

  const toggleReleaseExpand = (id: number) => {
    setExpandedReleases((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const toggleIssueExpand = (id: number) => {
    setExpandedIssues((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  // Issue / PR Comments & Actions
  const [selectedIssueForComments, setSelectedIssueForComments] = useState<{
    number: number;
    title: string;
    type: 'issue' | 'pr';
    state: string;
  } | null>(null);
  const [issueComments, setIssueComments] = useState<GitHubIssueComment[]>([]);
  const [commentsLoading, setCommentsLoading] = useState(false);
  const [newCommentText, setNewCommentText] = useState('');
  const [postingComment, setPostingComment] = useState(false);
  const [closingIssue, setClosingIssue] = useState(false);
  const [showDiffInCommitModal, setShowDiffInCommitModal] = useState(true);

  // Insights
  const [languages, setLanguages] = useState<Record<string, number>>({});
  const [contributors, setContributors] = useState<GitHubContributor[]>([]);

  useEffect(() => {
    if (visible && repo) {
      const defBranch = repo.default_branch || 'main';
      setSelectedBranch(defBranch);
      setStarsCount(repo.stargazers_count);
      setReadmeContent('');
      setFileTree([]);
      setCommits([]);
      setCommitsPage(1);
      setHasMoreCommits(true);
      setIssues([]);
      setPrs([]);
      setIssuesPage(1);
      setHasMoreIssues(true);
      setWorkflowRuns([]);
      setRunsPage(1);
      setHasMoreRuns(true);
      setReleases([]);
      setReleasesPage(1);
      setHasMoreReleases(true);
      setExpandedReleases({});
      setExpandedIssues({});
      setLanguages({});
      setContributors([]);
      setCurrentPath('');
      setViewingFile(null);
      setSelectedCommit(null);
      setSelectedIssueForComments(null);
      setIssueComments([]);
      setNewCommentText('');
      if (settings.defaultRepoDetailTab) {
        setActiveTab(settings.defaultRepoDetailTab);
      }

      const [owner, name] = getRepoOwnerAndName();
      CacheService.get<string>(CacheKeys.REPO_README(owner, name)).then((cached) => {
        if (cached) setReadmeContent(cached);
      });
      GitHubApiService.isRepoStarred(owner, name).then((starred) => {
        setIsStarred(starred);
      });
      GitHubApiService.getRepoBranches(owner, name).then((bList) => {
        if (bList.length > 0) {
          setBranches(bList);
          const currentBranch = repo.default_branch || 'main';
          const currentExists = bList.some((b) => b.name === currentBranch);
          const targetBranch = currentExists
            ? currentBranch
            : (bList.find((b) => b.name === 'master')?.name || bList[0]?.name || 'main');
          if (targetBranch !== currentBranch) {
            setSelectedBranch(targetBranch);
            loadTabData(targetBranch);
          }
        }
      });
    }
  }, [visible, repo]);

  useEffect(() => {
    if (visible && repo) {
      loadTabData();
    }
  }, [visible, repo, activeTab, selectedBranch]);

  const loadTabData = async (branchRef?: string) => {
    if (!repo) return;
    setLoading(true);
    const branch = branchRef || selectedBranch;

    try {
      const [owner, name] = getRepoOwnerAndName();

      if (activeTab === 'readme') {
        const cacheKey = CacheKeys.REPO_README(owner, name);
        if (!readmeContent) {
          const cached = await CacheService.get<string>(cacheKey);
          if (cached) {
            setReadmeContent(cached);
            setLoading(false);
          }
        }
        const md = await GitHubApiService.getRepoReadme(owner, name);
        if (md) {
          setReadmeContent(md);
          CacheService.set(cacheKey, md);
        }
      } else if (activeTab === 'code' && fileTree.length === 0) {
        const tree = await GitHubApiService.getRepoTree(owner, name, currentPath, branch);
        setFileTree(tree);
      } else if (activeTab === 'commits' && commits.length === 0) {
        setCommitsPage(1);
        const cList = await GitHubApiService.getRepoCommits(
          owner,
          name,
          branch,
          1,
          COMMITS_PAGE_SIZE
        );
        setCommits(cList);
        setHasMoreCommits(cList.length >= COMMITS_PAGE_SIZE);
      } else if (activeTab === 'issues' && issues.length === 0 && prs.length === 0) {
        setIssuesPage(1);
        const { issues: iList, prs: pList } =
          await GitHubApiService.getIssuesAndPRs(
            owner,
            name,
            1,
            ISSUES_PAGE_SIZE
          );
        setIssues(iList);
        setPrs(pList);
        setHasMoreIssues(iList.length + pList.length >= ISSUES_PAGE_SIZE);
      } else if (activeTab === 'actions' && workflowRuns.length === 0) {
        setRunsPage(1);
        const runs = await GitHubApiService.getWorkflowRuns(
          owner,
          name,
          1,
          RUNS_PAGE_SIZE
        );
        setWorkflowRuns(runs);
        setHasMoreRuns(runs.length >= RUNS_PAGE_SIZE);
      } else if (activeTab === 'releases' && releases.length === 0) {
        setReleasesPage(1);
        const rels = await GitHubApiService.getRepoReleases(
          owner,
          name,
          1,
          RELEASES_PAGE_SIZE
        );
        setReleases(rels);
        setHasMoreReleases(rels.length >= RELEASES_PAGE_SIZE);
      } else if (activeTab === 'insights' && Object.keys(languages).length === 0) {
        const [langMap, contribList] = await Promise.all([
          GitHubApiService.getRepoLanguages(owner, name),
          GitHubApiService.getRepoContributors(owner, name),
        ]);
        setLanguages(langMap);
        setContributors(contribList);
      }
    } catch (e) {
      console.warn('Error loading repo tab', e);
    } finally {
      setLoading(false);
    }
  };

  const handleCommitAndPush = async () => {
    if (!repo || !viewingFile) return;
    setIsPushing(true);

    const [owner, name] = getRepoOwnerAndName();
    const finalMsg = commitDescription.trim()
      ? `${commitMessage.trim()}\n\n${commitDescription.trim()}`
      : commitMessage.trim() || `Update ${viewingFile.name}`;

    const res = await GitHubApiService.updateFileContent(
      owner,
      name,
      viewingFile.path,
      editContent,
      finalMsg,
      viewingFile.sha,
      selectedBranch
    );

    setIsPushing(false);

    if (res.success) {
      setCommitModalVisible(false);
      setIsEditing(false);
      setFileContent(editContent);
      if (res.commitSha) {
        setViewingFile((prev) => (prev ? { ...prev, sha: res.commitSha! } : prev));
      }

      // Refresh directory tree to keep shas current
      GitHubApiService.getRepoTree(owner, name, currentPath, selectedBranch).then((tree) => {
        if (tree && tree.length > 0) setFileTree(tree);
      });

      showDialog({
        title: 'Changes Pushed! 🚀',
        message: `Successfully committed and pushed to "${selectedBranch}".`,
        type: 'success',
        buttons: [{ text: 'OK', onPress: hideDialog }],
      });
    } else {
      showDialog({
        title: 'Push Failed',
        message: res.message || 'Could not commit changes to repository.',
        type: 'danger',
        buttons: [{ text: 'OK', onPress: hideDialog }],
      });
    }
  };

  // ── Branch management handlers ────────────────────────────────────────────

  const refreshBranches = async () => {
    if (!repo) return;
    const [owner, name] = getRepoOwnerAndName();
    const bList = await GitHubApiService.getRepoBranches(owner, name);
    if (bList.length > 0) setBranches(bList);
  };

  const handleCreateBranch = async () => {
    if (!repo || !newBranchName.trim()) return;
    setBranchActionLoading(true);
    const [owner, name] = getRepoOwnerAndName();
    const res = await GitHubApiService.createBranch(owner, name, newBranchName.trim(), selectedBranch);
    setBranchActionLoading(false);
    if (res.success) {
      await refreshBranches();
      setNewBranchName('');
      setBranchActionMode('list');
      showDialog({
        title: 'Branch Created ✅',
        message: `Branch "${newBranchName.trim()}" created from "${selectedBranch}".`,
        type: 'success',
        buttons: [{ text: 'Switch to it', style: 'primary', onPress: () => { hideDialog(); handleSelectBranch(newBranchName.trim()); } },
                  { text: 'Stay', onPress: hideDialog }],
      });
    } else {
      showDialog({ title: 'Failed', message: res.message, type: 'danger', buttons: [{ text: 'OK', onPress: hideDialog }] });
    }
  };

  const handleDeleteBranch = async () => {
    if (!repo || !deleteBranchTarget) return;
    if (deleteBranchTarget === selectedBranch) {
      showDialog({ title: 'Cannot Delete', message: 'Switch to a different branch before deleting this one.', type: 'warning', buttons: [{ text: 'OK', onPress: hideDialog }] });
      return;
    }
    setBranchActionLoading(true);
    const [owner, name] = getRepoOwnerAndName();
    const res = await GitHubApiService.deleteBranch(owner, name, deleteBranchTarget);
    setBranchActionLoading(false);
    if (res.success) {
      await refreshBranches();
      setDeleteBranchTarget('');
      setBranchActionMode('list');
      showDialog({ title: 'Branch Deleted 🗑️', message: `"${deleteBranchTarget}" was deleted.`, type: 'success', buttons: [{ text: 'OK', onPress: hideDialog }] });
    } else {
      showDialog({ title: 'Failed', message: res.message, type: 'danger', buttons: [{ text: 'OK', onPress: hideDialog }] });
    }
  };

  const handleRenameBranch = async () => {
    if (!repo || !renameBranchTarget || !renameNewName.trim()) return;
    setBranchActionLoading(true);
    const [owner, name] = getRepoOwnerAndName();
    const res = await GitHubApiService.renameBranch(owner, name, renameBranchTarget, renameNewName.trim());
    setBranchActionLoading(false);
    if (res.success) {
      if (selectedBranch === renameBranchTarget) setSelectedBranch(renameNewName.trim());
      await refreshBranches();
      setRenameBranchTarget('');
      setRenameNewName('');
      setBranchActionMode('list');
      showDialog({ title: 'Branch Renamed ✏️', message: `"${renameBranchTarget}" → "${renameNewName.trim()}"`, type: 'success', buttons: [{ text: 'OK', onPress: hideDialog }] });
    } else {
      showDialog({ title: 'Failed', message: res.message, type: 'danger', buttons: [{ text: 'OK', onPress: hideDialog }] });
    }
  };

  const handleMergeBranch = async () => {
    if (!repo || !mergeBranchHead || !mergeBranchBase) return;
    setBranchActionLoading(true);
    const [owner, name] = getRepoOwnerAndName();
    const res = await GitHubApiService.mergeBranch(owner, name, mergeBranchBase, mergeBranchHead, mergeCommitMsg || undefined);
    setBranchActionLoading(false);
    if (res.success) {
      setMergeBranchHead('');
      setMergeBranchBase('');
      setMergeCommitMsg('');
      setBranchModalVisible(false);
      setBranchActionMode('list');
      showDialog({ title: 'Merged! 🎉', message: res.message || `"${mergeBranchHead}" merged into "${mergeBranchBase}".`, type: 'success', buttons: [{ text: 'OK', onPress: hideDialog }] });
    } else {
      showDialog({ title: 'Merge Failed', message: res.message, type: 'danger', buttons: [{ text: 'OK', onPress: hideDialog }] });
    }
  };

  // ── PR creation handler ───────────────────────────────────────────────────

  const handleCreatePR = async () => {
    if (!repo || !prTitle.trim() || !prHead || !prBase) return;
    setIsPrCreating(true);
    const [owner, name] = getRepoOwnerAndName();
    const res = await GitHubApiService.createPullRequest(owner, name, prTitle.trim(), prHead, prBase, prBody);
    setIsPrCreating(false);
    if (res.success) {
      setPrModalVisible(false);
      setPrTitle('');
      setPrBody('');
      showDialog({
        title: 'PR Created! 🚀',
        message: `Pull Request #${res.number} created.`,
        type: 'success',
        buttons: [
          { text: 'Open in Browser', style: 'primary', onPress: () => { hideDialog(); if (res.url) Linking.openURL(res.url); } },
          { text: 'Done', onPress: hideDialog },
        ],
      });
    } else {
      showDialog({ title: 'Failed', message: res.message, type: 'danger', buttons: [{ text: 'OK', onPress: hideDialog }] });
    }
  };

  // ── New file handler ──────────────────────────────────────────────────────

  const handleCreateNewFile = async () => {
    if (!repo || !newFileName.trim()) return;
    setIsCreatingFile(true);
    const [owner, name] = getRepoOwnerAndName();
    const filePath = currentPath ? `${currentPath}/${newFileName.trim()}` : newFileName.trim();
    const res = await GitHubApiService.createFile(
      owner, name, filePath, newFileContent,
      newFileCommitMsg.trim() || `Add ${newFileName.trim()}`,
      selectedBranch
    );
    setIsCreatingFile(false);
    if (res.success) {
      setNewFileModalVisible(false);
      setNewFileName('');
      setNewFileContent('');
      setNewFileCommitMsg('');
      const tree = await GitHubApiService.getRepoTree(owner, name, currentPath, selectedBranch);
      if (tree && tree.length > 0) setFileTree(tree);
      showDialog({ title: 'File Created ✅', message: `"${filePath}" committed to "${selectedBranch}".`, type: 'success', buttons: [{ text: 'OK', onPress: hideDialog }] });
    } else {
      showDialog({ title: 'Failed', message: res.message, type: 'danger', buttons: [{ text: 'OK', onPress: hideDialog }] });
    }
  };

  useEffect(() => {
    if (!visible) return;
    const sub = ApkInstaller.addProgressListener((event) => {
      if (event.progress >= 0) {
        setApkInstallProgress(Math.round(event.progress * 100));
      } else {
        setApkInstallProgress(null);
      }
    });
    return () => {
      sub?.remove();
    };
  }, [visible]);

  const handleReleaseAssetPress = async (asset: GitHubRelease['assets'][number]) => {
    const isApk = asset.name.toLowerCase().endsWith('.apk');
    if (!isApk || Platform.OS !== 'android' || !ApkInstaller.isAvailable()) {
      Linking.openURL(asset.browser_download_url).catch(() => {});
      return;
    }

    if (installingAssetId !== null) return;

    setInstallingAssetId(asset.id);
    setApkInstallProgress(0);

    try {
      const activeAcc = AccountService.getActiveAccount();
      const token = activeAcc?.token || GitHubApiService.getToken();
      const isGitHub = !activeAcc || activeAcc.provider === 'github';
      const useApiAssetUrl = isGitHub && !!token && !!asset.url;
      const targetUrl = useApiAssetUrl ? asset.url! : asset.browser_download_url;
      const authHeader = useApiAssetUrl ? `Bearer ${token}` : null;
      const acceptHeader = useApiAssetUrl ? 'application/octet-stream' : null;

      const result = await ApkInstaller.installApkFromUrl(
        targetUrl,
        asset.name,
        authHeader,
        acceptHeader
      );

      if (result.status === 'needs_permission') {
        showDialog({
          title: 'Allow App Installs',
          message:
            'Allow GitPulse to install apps from unknown sources in Android Settings, then tap this APK again to install directly.',
          type: 'info',
          buttons: [
            {
              text: 'Open Settings',
              style: 'primary',
              onPress: () => {
                hideDialog();
                ApkInstaller.openInstallPermissionSettings();
              },
            },
            { text: 'Cancel', onPress: hideDialog },
          ],
        });
      } else if (result.status === 'unsupported') {
        Linking.openURL(asset.browser_download_url).catch(() => {});
      }
    } catch (err: any) {
      showDialog({
        title: 'APK Install Failed',
        message: err?.message || 'Could not install this APK directly.',
        type: 'danger',
        buttons: [
          {
            text: 'Open in Browser',
            style: 'primary',
            onPress: () => {
              hideDialog();
              Linking.openURL(asset.browser_download_url).catch(() => {});
            },
          },
          { text: 'Close', onPress: hideDialog },
        ],
      });
    } finally {
      setInstallingAssetId(null);
      setApkInstallProgress(null);
    }
  };

  const goToCommitsPage = async (newPage: number) => {
    if (!repo || loadingMoreCommits || newPage < 1) return;
    setLoadingMoreCommits(true);
    const [owner, name] = getRepoOwnerAndName();
    const list = await GitHubApiService.getRepoCommits(
      owner,
      name,
      selectedBranch,
      newPage,
      COMMITS_PAGE_SIZE
    );
    setCommits(list);
    setHasMoreCommits(list.length >= COMMITS_PAGE_SIZE);
    setCommitsPage(newPage);
    setLoadingMoreCommits(false);
  };

  const goToIssuesPage = async (newPage: number) => {
    if (!repo || loadingMoreIssues || newPage < 1) return;
    setLoadingMoreIssues(true);
    const [owner, name] = getRepoOwnerAndName();
    const { issues: moreI, prs: moreP } = await GitHubApiService.getIssuesAndPRs(
      owner,
      name,
      newPage,
      ISSUES_PAGE_SIZE
    );
    setIssues(moreI);
    setPrs(moreP);
    setHasMoreIssues(moreI.length + moreP.length >= ISSUES_PAGE_SIZE);
    setIssuesPage(newPage);
    setLoadingMoreIssues(false);
  };

  const loadIssueComments = async (issueNumber: number) => {
    if (!repo) return;
    setCommentsLoading(true);
    const [owner, name] = getRepoOwnerAndName();
    const comments = await GitHubApiService.getIssueComments(owner, name, issueNumber);
    setIssueComments(comments);
    setCommentsLoading(false);
  };

  const handlePostComment = async () => {
    if (!newCommentText.trim() || !repo || !selectedIssueForComments || postingComment) return;
    setPostingComment(true);
    const [owner, name] = getRepoOwnerAndName();
    const res = await GitHubApiService.postIssueComment(
      owner,
      name,
      selectedIssueForComments.number,
      newCommentText.trim()
    );
    if (res.success && res.comment) {
      setIssueComments((prev) => [...prev, res.comment!]);
      setNewCommentText('');
    } else {
      showDialog({
        title: 'Error',
        message: 'Failed to post comment. Check your permissions and token scopes.',
        type: 'danger',
        buttons: [{ text: 'OK', onPress: hideDialog }],
      });
    }
    setPostingComment(false);
  };

  const handleToggleIssueState = async () => {
    if (!repo || !selectedIssueForComments || closingIssue) return;
    setClosingIssue(true);
    const [owner, name] = getRepoOwnerAndName();
    const isOpen = selectedIssueForComments.state === 'open';
    const ok = isOpen
      ? await GitHubApiService.closeIssueOrPR(
          owner,
          name,
          selectedIssueForComments.number,
          selectedIssueForComments.type
        )
      : await GitHubApiService.reopenIssueOrPR(
          owner,
          name,
          selectedIssueForComments.number,
          selectedIssueForComments.type
        );

    if (ok.success) {
      const newState = isOpen ? 'closed' : 'open';
      setSelectedIssueForComments((prev) => (prev ? { ...prev, state: newState } : null));
      if (selectedIssueForComments.type === 'issue') {
        setIssues((prev) =>
          prev.map((i) =>
            i.number === selectedIssueForComments.number ? { ...i, state: newState } : i
          )
        );
      } else {
        setPrs((prev) =>
          prev.map((p) =>
            p.number === selectedIssueForComments.number ? { ...p, state: newState } : p
          )
        );
      }
    } else {
      showDialog({
        title: 'Error',
        message: `Failed to ${isOpen ? 'close' : 'reopen'} ${selectedIssueForComments.type}.`,
        type: 'danger',
        buttons: [{ text: 'OK', onPress: hideDialog }],
      });
    }
    setClosingIssue(false);
  };

  // Pre-commit diff calculation
  const commitDiffLines = useMemo(() => {
    if (!isEditing || !fileContent) return [];
    const oldLines = fileContent.split('\n');
    const newLines = editContent.split('\n');
    const maxLen = Math.max(oldLines.length, newLines.length);
    const diffs: { type: 'add' | 'del' | 'ctx'; text: string; lineNo: number }[] = [];
    for (let i = 0; i < maxLen; i++) {
      const oldL = oldLines[i];
      const newL = newLines[i];
      if (oldL !== newL) {
        if (oldL !== undefined) {
          diffs.push({ type: 'del', text: oldL, lineNo: i + 1 });
        }
        if (newL !== undefined) {
          diffs.push({ type: 'add', text: newL, lineNo: i + 1 });
        }
      }
    }
    return diffs;
  }, [fileContent, editContent, isEditing]);

  const commitDiffAdditions = useMemo(
    () => commitDiffLines.filter((l) => l.type === 'add').length,
    [commitDiffLines]
  );
  const commitDiffDeletions = useMemo(
    () => commitDiffLines.filter((l) => l.type === 'del').length,
    [commitDiffLines]
  );

  const goToWorkflowRunsPage = async (newPage: number) => {
    if (!repo || loadingMoreRuns || newPage < 1) return;
    setLoadingMoreRuns(true);
    const [owner, name] = getRepoOwnerAndName();
    const list = await GitHubApiService.getWorkflowRuns(
      owner,
      name,
      newPage,
      RUNS_PAGE_SIZE
    );
    setWorkflowRuns(list);
    setHasMoreRuns(list.length >= RUNS_PAGE_SIZE);
    setRunsPage(newPage);
    setLoadingMoreRuns(false);
  };

  const goToReleasesPage = async (newPage: number) => {
    if (!repo || loadingMoreReleases || newPage < 1) return;
    setLoadingMoreReleases(true);
    const [owner, name] = getRepoOwnerAndName();
    const list = await GitHubApiService.getRepoReleases(
      owner,
      name,
      newPage,
      RELEASES_PAGE_SIZE
    );
    setReleases(list);
    setHasMoreReleases(list.length >= RELEASES_PAGE_SIZE);
    setReleasesPage(newPage);
    setLoadingMoreReleases(false);
  };

  const handleSelectBranch = async (branchName: string) => {
    setSelectedBranch(branchName);
    setBranchModalVisible(false);
    if (!repo) return;

    const [owner, name] = getRepoOwnerAndName();
    if (activeTab === 'code') {
      setLoading(true);
      setCurrentPath('');
      setViewingFile(null);
      const tree = await GitHubApiService.getRepoTree(owner, name, '', branchName);
      setFileTree(tree);
      setLoading(false);
    } else if (activeTab === 'commits') {
      setLoading(true);
      setSelectedCommit(null);
      setSelectedIssueForComments(null);
      setIssueComments([]);
      setNewCommentText('');
      setCommitsPage(1);
      const cList = await GitHubApiService.getRepoCommits(
        owner,
        name,
        branchName,
        1,
        COMMITS_PAGE_SIZE
      );
      setCommits(cList);
      setHasMoreCommits(cList.length >= COMMITS_PAGE_SIZE);
      setLoading(false);
    }
  };

  const handleToggleStar = async () => {
    if (!repo || starLoading) return;
    setStarLoading(true);
    const [owner, name] = getRepoOwnerAndName();

    try {
      if (isStarred) {
        const ok = await GitHubApiService.unstarRepo(owner, name);
        if (ok) {
          setIsStarred(false);
          setStarsCount((prev) => Math.max(0, prev - 1));
        }
      } else {
        const ok = await GitHubApiService.starRepo(owner, name);
        if (ok) {
          setIsStarred(true);
          setStarsCount((prev) => prev + 1);
        }
      }
    } catch (e) {
      console.warn('Star toggle error', e);
    } finally {
      setStarLoading(false);
    }
  };

  const navigateToDirectory = useCallback(async (dirPath: string) => {
    if (!repo) return;
    setLoading(true);
    setCurrentPath(dirPath);
    setViewingFile(null);

    const [owner, name] = getRepoOwnerAndName();
    const tree = await GitHubApiService.getRepoTree(
      owner,
      name,
      dirPath,
      selectedBranch
    );
    setFileTree(tree);
    setLoading(false);
  }, [repo, getRepoOwnerAndName, selectedBranch]);

  const navigateUp = useCallback(async () => {
    if (!currentPath) return;
    const parts = currentPath.split('/');
    parts.pop();
    const parentPath = parts.join('/');
    await navigateToDirectory(parentPath);
  }, [currentPath, navigateToDirectory]);

  const openFile = async (item: GitHubFileItem) => {
    if (!repo) return;
    setLoading(true);
    setViewingFile(item);
    setFileSearchQuery('');
    setShowingFileHistory(false);
    setFileCommits([]);
    setIsEditing(false);
    setEditContent('');

    // If it's a known binary file, skip fetching raw text to avoid OOM or binary crashes
    if (isBinaryFile(item)) {
      setFileContent('');
      setLoading(false);
      return;
    }

    try {
      const [owner, name] = getRepoOwnerAndName();
      const content = await GitHubApiService.getFileContent(
        owner,
        name,
        item.path,
        selectedBranch
      );
      const raw = typeof content === 'string' ? content : '';
      const MAX_PREVIEW_BYTES = 1024 * 1024; // 1MB limit for safe mobile rendering
      if (raw.length > MAX_PREVIEW_BYTES) {
        setFileContent(
          raw.slice(0, 500000) +
            '\n\n// ⚠️ File exceeds 1MB. Truncated for smooth mobile rendering & editor stability.'
        );
      } else {
        setFileContent(raw);
      }
    } catch (e) {
      console.warn('Failed to load file content', e);
      setFileContent('');
    } finally {
      setLoading(false);
    }
  };

  const handleShare = async () => {
    if (!repo) return;
    try {
      await Share.share({
        message: `${repo.full_name} on GitHub: ${repo.html_url}`,
        url: repo.html_url,
      });
    } catch {
      // ignore
    }
  };

  const loadFileHistory = async (filePath: string) => {
    if (!repo) return;
    setFileCommitsLoading(true);
    setShowingFileHistory(true);
    try {
      const [owner, name] = getRepoOwnerAndName();
      const list = await GitHubApiService.getRepoCommits(
        owner,
        name,
        selectedBranch,
        1,
        50,
        filePath
      );
      setFileCommits(list);
    } catch (e) {
      console.warn('Failed to load file history', e);
      setFileCommits([]);
    } finally {
      setFileCommitsLoading(false);
    }
  };

  const handleShareFile = async () => {
    if (!repo || !viewingFile) return;
    try {
      const fileUrl =
        viewingFile.html_url ||
        `${repo.html_url}/blob/${selectedBranch}/${viewingFile.path}`;
      await Share.share({
        message: `${viewingFile.name} (${viewingFile.path}) in ${repo.full_name}: ${fileUrl}`,
        url: fileUrl,
      });
    } catch {
      // ignore
    }
  };

  const handlePromptDeleteFile = () => {
    if (!viewingFile) return;
    setDeleteFileMessage(`Delete ${viewingFile.name}`);
    setDeleteFileModalVisible(true);
  };

  const handleExecuteDeleteFile = async () => {
    if (!repo || !viewingFile) return;
    setIsDeletingFile(true);

    const [owner, name] = getRepoOwnerAndName();
    const res = await GitHubApiService.deleteFile(
      owner,
      name,
      viewingFile.path,
      deleteFileMessage.trim() || `Delete ${viewingFile.name}`,
      viewingFile.sha,
      selectedBranch
    );

    setIsDeletingFile(false);

    if (res.success) {
      const deletedName = viewingFile.name;
      setDeleteFileModalVisible(false);
      setViewingFile(null);
      setFileContent('');
      setShowingFileHistory(false);
      showDialog({
        title: 'File Deleted 🗑️',
        message: `Successfully deleted "${deletedName}" and pushed commit to branch "${selectedBranch}".`,
        type: 'success',
        icon: '✅',
        buttons: [{ text: 'OK', style: 'success', onPress: hideDialog }],
      });
      // Refresh directory tree
      navigateToDirectory(currentPath);
    } else {
      showDialog({
        title: 'Delete Failed ⚠️',
        message: res.message || 'Could not delete file from repository.',
        type: 'danger',
        icon: '⚠️',
        buttons: [{ text: 'Dismiss', style: 'primary', onPress: hideDialog }],
      });
    }
  };

  const lastBackRef = useRef(0);

  const handleBackAction = useCallback((): boolean => {
    const now = Date.now();
    if (now - lastBackRef.current < 250) {
      return true;
    }
    lastBackRef.current = now;

    // 1. Dismiss active custom alert/confirmation dialog
    if (dialogConfig.visible) {
      hideDialog();
      return true;
    }

    // 2. Dismiss repo deletion confirmation modal
    if (safetyModalVisible) {
      if (!isDeletingRepo) {
        setSafetyModalVisible(false);
      }
      return true;
    }

    // 3. Dismiss file deletion modal
    if (deleteFileModalVisible) {
      if (!isDeletingFile) {
        setDeleteFileModalVisible(false);
      }
      return true;
    }

    // 4. Dismiss mobile commit modal
    if (commitModalVisible) {
      if (!isPushing) {
        setCommitModalVisible(false);
      }
      return true;
    }

    // 5. Dismiss branch switcher modal
    if (branchModalVisible) {
      setBranchModalVisible(false);
      return true;
    }

    // 6. If issue/PR comments drawer is open
    if (selectedIssueForComments) {
      setSelectedIssueForComments(null);
      return true;
    }

    // 7. If selected commit detail card is open (either from Commits tab or File History)
    if (selectedCommit) {
      setSelectedCommit(null);
      return true;
    }

    // 7. If in file history view -> return to file content view
    if (showingFileHistory) {
      setShowingFileHistory(false);
      return true;
    }

    // 8. Code editor active -> prompt if dirty or cancel editing
    if (isEditing) {
      if (editContent !== fileContent) {
        showDialog({
          title: 'Discard Changes?',
          message: 'You have unsaved changes in this file. Are you sure you want to discard them?',
          type: 'warning',
          buttons: [
            { text: 'Keep Editing', style: 'cancel', onPress: hideDialog },
            {
              text: 'Discard',
              style: 'destructive',
              onPress: () => {
                hideDialog();
                setIsEditing(false);
                setEditContent('');
              },
            },
          ],
        });
      } else {
        setIsEditing(false);
        setEditContent('');
      }
      return true;
    }

    // 9. Viewing a file (file content viewer) -> return to current folder level
    if (viewingFile) {
      setViewingFile(null);
      setFileSearchQuery('');
      setShowingFileHistory(false);
      return true;
    }

    // 10. Filter active on directory tree -> clear filter first
    if (activeTab === 'code' && codeFilterQuery.trim() !== '') {
      setCodeFilterQuery('');
      return true;
    }

    // 11. Inside a subdirectory (Code tab) -> navigate up one level
    if (activeTab === 'code' && currentPath !== '') {
      navigateUp();
      return true;
    }

    // 12. Root level of repository modal -> close modal
    onClose();
    return true;
  }, [
    dialogConfig.visible,
    safetyModalVisible,
    isDeletingRepo,
    deleteFileModalVisible,
    isDeletingFile,
    commitModalVisible,
    isPushing,
    branchModalVisible,
    selectedCommit,
    showingFileHistory,
    isEditing,
    editContent,
    fileContent,
    viewingFile,
    activeTab,
    codeFilterQuery,
    currentPath,
    hideDialog,
    showDialog,
    navigateUp,
    onClose,
  ]);

  useEffect(() => {
    if (!visible) return;

    const onBackPress = () => {
      handleBackAction();
      return true;
    };

    const subscription = BackHandler.addEventListener(
      'hardwareBackPress',
      onBackPress
    );
    return () => subscription.remove();
  }, [visible, handleBackAction]);

  if (!repo) return null;

  const isDeepNav = Boolean(
    viewingFile ||
    isEditing ||
    showingFileHistory ||
    selectedCommit ||
    (activeTab === 'code' && currentPath !== '')
  );

  // Language Breakdown Calculations
  const totalBytes = Object.values(languages).reduce((sum, b) => sum + b, 0);
  const languageList = Object.entries(languages)
    .map(([lang, bytes]) => ({
      name: lang,
      bytes,
      percentage: totalBytes > 0 ? (bytes / totalBytes) * 100 : 0,
      color: LANGUAGE_COLORS[lang] || colors.primary,
    }))
    .sort((a, b) => b.bytes - a.bytes);

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={() => { handleBackAction(); }}>
      <View style={styles.container}>
        {/* Header Bar */}
        <View style={styles.header}>
          <TouchableOpacity
            onPress={handleBackAction}
            style={styles.closeButton}
            accessibilityLabel={isDeepNav ? 'Go back' : 'Close repository modal'}
          >
            <Text style={styles.closeButtonText}>{isDeepNav ? '←' : '✕'}</Text>
          </TouchableOpacity>

          <View style={styles.headerTitleBox}>
            <Text style={styles.repoName} numberOfLines={1}>
              {repo.name}
            </Text>
            <Text style={styles.repoOwner} numberOfLines={1}>
              {viewingFile
                ? viewingFile.path
                : currentPath
                ? `/${currentPath}`
                : repo.owner.login}
            </Text>
          </View>

          {/* Star & Share Buttons */}
          <View style={styles.headerActions}>
            <TouchableOpacity
              onPress={handleToggleStar}
              style={[
                styles.iconButton,
                isStarred && styles.iconButtonStarred,
              ]}
              disabled={starLoading}
            >
              {starLoading ? (
                <ActivityIndicator size="small" color={colors.primary} />
              ) : (
                <Text style={styles.actionIcon}>{isStarred ? '⭐' : '☆'}</Text>
              )}
            </TouchableOpacity>

            <TouchableOpacity onPress={handleShare} style={styles.iconButton}>
              <Text style={styles.actionIcon}>🔗</Text>
            </TouchableOpacity>

            {isDeepNav && (
              <TouchableOpacity
                onPress={() => {
                  if (isEditing && editContent !== fileContent) {
                    showDialog({
                      title: 'Discard Changes?',
                      message: 'You have unsaved changes. Discard and exit repository?',
                      type: 'warning',
                      buttons: [
                        { text: 'Keep Editing', style: 'cancel', onPress: hideDialog },
                        {
                          text: 'Discard & Close',
                          style: 'destructive',
                          onPress: () => {
                            hideDialog();
                            setIsEditing(false);
                            setEditContent('');
                            onClose();
                          },
                        },
                      ],
                    });
                    return;
                  }
                  onClose();
                }}
                style={styles.iconButton}
                accessibilityLabel="Close repository"
              >
                <Text style={styles.actionIcon}>✕</Text>
              </TouchableOpacity>
            )}
          </View>
        </View>

        {/* Quick Stats & Branch Switcher Bar */}
        <View style={styles.statsBar}>
          <TouchableOpacity
            style={styles.statPill}
            onPress={handleToggleStar}
            activeOpacity={0.7}
          >
            <Text style={styles.statIcon}>{isStarred ? '⭐' : '☆'}</Text>
            <Text style={styles.statValue}>{starsCount}</Text>
          </TouchableOpacity>

          <View style={styles.statPill}>
            <Text style={styles.statIcon}>🍴</Text>
            <Text style={styles.statValue}>{repo.forks_count}</Text>
          </View>

          {/* Branch Switcher Pill */}
          <TouchableOpacity
            style={[styles.statPill, styles.branchPill]}
            onPress={() => setBranchModalVisible(true)}
            activeOpacity={0.7}
          >
            <Text style={styles.statIcon}>🌿</Text>
            <Text style={styles.branchPillText} numberOfLines={1}>
              {selectedBranch}
            </Text>
            <Text style={styles.dropdownCaret}>▾</Text>
          </TouchableOpacity>

          {repo.language && (
            <View style={styles.statPill}>
              <View
                style={[
                  styles.languageDot,
                  {
                    backgroundColor:
                      LANGUAGE_COLORS[repo.language] || colors.primary,
                  },
                ]}
              />
              <Text style={styles.statValue}>{repo.language}</Text>
            </View>
          )}
        </View>

        {/* Local Time Meta Row */}
        <View style={styles.repoMetaTimeRow}>
          <Text style={styles.repoMetaTimeText}>
🕒 Updated {formatRepoTimestamp(repo.updated_at)}
          </Text>
          {repo.pushed_at ? (
            <Text style={styles.repoMetaTimeText}>
🚀 Pushed {formatRepoTimestamp(repo.pushed_at)}
            </Text>
          ) : null}
        </View>

        {/* Scrollable Tab Bar (Never truncated) */}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={styles.tabsScrollView}
          contentContainerStyle={styles.tabsRow}
        >
          <TouchableOpacity
            style={[styles.tab, activeTab === 'readme' && styles.tabActive]}
            onPress={() => setActiveTab('readme')}
          >
            <Text
              style={[
                styles.tabText,
                activeTab === 'readme' && styles.tabTextActive,
              ]}
            >
              README
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.tab, activeTab === 'code' && styles.tabActive]}
            onPress={() => setActiveTab('code')}
          >
            <Text
              style={[
                styles.tabText,
                activeTab === 'code' && styles.tabTextActive,
              ]}
            >
              Code
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.tab, activeTab === 'commits' && styles.tabActive]}
            onPress={() => setActiveTab('commits')}
          >
            <Text
              style={[
                styles.tabText,
                activeTab === 'commits' && styles.tabTextActive,
              ]}
            >
              Commits
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.tab, activeTab === 'issues' && styles.tabActive]}
            onPress={() => setActiveTab('issues')}
          >
            <Text
              style={[
                styles.tabText,
                activeTab === 'issues' && styles.tabTextActive,
              ]}
            >
              PR & Issues
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.tab, activeTab === 'actions' && styles.tabActive]}
            onPress={() => setActiveTab('actions')}
          >
            <Text
              style={[
                styles.tabText,
                activeTab === 'actions' && styles.tabTextActive,
              ]}
            >
              Actions CI
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.tab, activeTab === 'releases' && styles.tabActive]}
            onPress={() => setActiveTab('releases')}
          >
            <Text
              style={[
                styles.tabText,
                activeTab === 'releases' && styles.tabTextActive,
              ]}
            >
              Releases
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.tab, activeTab === 'insights' && styles.tabActive]}
            onPress={() => setActiveTab('insights')}
          >
            <Text
              style={[
                styles.tabText,
                activeTab === 'insights' && styles.tabTextActive,
              ]}
            >
              Insights
            </Text>
          </TouchableOpacity>
        </ScrollView>

        {/* Content Body */}
        {loading ? (
          <View style={styles.loadingContainer}>
            <ActivityIndicator size="large" color={colors.primary} />
          </View>
        ) : (
          <ScrollView
            style={styles.contentScroll}
            contentContainerStyle={styles.contentPadding}
          >
            {/* README TAB */}
            {activeTab === 'readme' && (
              <>
                <View style={styles.readmeCard}>
                  <View style={styles.readmeHeader}>
                    <Text style={styles.readmeHeaderTitle}>📖 README.md</Text>
                  </View>
                  <MarkdownWebView
                    htmlContent={readmeContent}
                    colors={colors}
                    isLoading={loading && !readmeContent}
                    emptyMessage="No README.md found in this repository."
                  />
                </View>

                {/* Danger Zone: Delete Repository (if owner / admin) */}
                {isOwner && settings.enableRepoDeletion && (
                  <View style={styles.dangerZoneCard}>
                    <View style={styles.dangerZoneHeader}>
                      <Text style={styles.dangerZoneTitle}>⚠️ Danger Zone</Text>
                    </View>
                    <View style={styles.dangerZoneContent}>
                      <View style={styles.dangerZoneTextWrap}>
                        <Text style={styles.dangerActionTitle}>
                          Delete this repository
                        </Text>
                        <Text style={styles.dangerActionDesc}>
                          Permanently delete {repo?.name} and all associated data from GitHub.
                        </Text>
                      </View>
                      <TouchableOpacity
                        style={styles.deleteRepoBtn}
                        onPress={handleOpenSafetyModal}
                        activeOpacity={0.7}
                      >
                        <Text style={styles.deleteRepoBtnText}>Delete</Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                )}
              </>
            )}

            {/* CODE TAB */}
            {activeTab === 'code' && (
              <View style={styles.codeContainer}>
                {viewingFile ? (
                  // File Content Viewer
                  <View style={styles.fileViewer}>
                    <View style={styles.fileViewerHeader}>
                      <TouchableOpacity
                        onPress={handleBackAction}
                        style={styles.backButton}
                      >
                        <Text style={styles.backButtonText}>
                          {isEditing ? '✕ Cancel' : `← ${viewingFile.name}`}
                        </Text>
                      </TouchableOpacity>

                      <View style={styles.fileViewerHeaderRight}>
                        <Text style={styles.fileSizeText}>
                          {isEditing
                            ? `${editContent.split('\n').length} lines`
                            : viewingFile.size
                            ? `${Math.round(viewingFile.size / 1024)} KB`
                            : ''}
                        </Text>

                        {isEditing && (
                          <TouchableOpacity
                            style={styles.pushActionBtn}
                            onPress={() => {
                              setCommitMessage(`Update ${viewingFile.name}`);
                              setCommitDescription('');
                              setCommitModalVisible(true);
                            }}
                            activeOpacity={0.7}
                          >
                            <Text style={styles.pushActionBtnText}>Push 🚀</Text>
                          </TouchableOpacity>
                        )}
                      </View>
                    </View>

                    {/* File Actions Bar: Edit, History, Share, Delete */}
                    {!isEditing && (
                      <View style={styles.fileActionsBar}>
                        {!isBinaryFile(viewingFile, fileContent) && (
                          <TouchableOpacity
                            style={styles.fileActionBtn}
                            onPress={() => {
                              setEditContent(fileContent);
                              setIsEditing(true);
                            }}
                            activeOpacity={0.7}
                          >
                            <Text style={styles.fileActionBtnText}>✏️ Edit</Text>
                          </TouchableOpacity>
                        )}

                        <TouchableOpacity
                          style={[
                            styles.fileActionBtn,
                            showingFileHistory && styles.fileActionBtnActive,
                          ]}
                          onPress={() => {
                            if (showingFileHistory) {
                              setShowingFileHistory(false);
                            } else {
                              loadFileHistory(viewingFile.path);
                            }
                          }}
                          activeOpacity={0.7}
                        >
                          <Text style={styles.fileActionBtnText}>
                            {showingFileHistory ? '📄 View Code' : '🕒 History'}
                          </Text>
                        </TouchableOpacity>

                        <TouchableOpacity
                          style={styles.fileActionBtn}
                          onPress={handleShareFile}
                          activeOpacity={0.7}
                        >
                          <Text style={styles.fileActionBtnText}>🔗 Share</Text>
                        </TouchableOpacity>

                        <TouchableOpacity
                          style={[styles.fileActionBtn, styles.fileActionBtnDanger]}
                          onPress={handlePromptDeleteFile}
                          activeOpacity={0.7}
                        >
                          <Text style={[styles.fileActionBtnText, styles.fileActionBtnDangerText]}>
                            🗑️ Delete
                          </Text>
                        </TouchableOpacity>
                      </View>
                    )}

                    {isEditing ? (
                      <View style={styles.editorWrapper}>
                        <View style={styles.editorMetaBar}>
                          <View style={styles.editorBranchPill}>
                            <Text style={styles.editorBranchText}>🌿 {selectedBranch}</Text>
                          </View>
                          <Text
                            style={[
                              styles.editorStatusText,
                              editContent !== fileContent && styles.editorStatusModified,
                            ]}
                          >
                            {editContent !== fileContent ? '● Modified' : '○ Clean'}
                          </Text>
                        </View>
                        <CodeEditorWebView
                          key={viewingFile?.path || 'editor'}
                          value={editContent}
                          onChange={setEditContent}
                          language={viewingFile?.name?.split('.').pop()}
                          isDark={colors.background === '#1e1e2e' || colors.background === '#0d1117' || (colors.background || '').startsWith('#0') || (colors.background || '').startsWith('#1')}
                        />
                      </View>
                    ) : showingFileHistory ? (
                      <View style={styles.fileHistoryContainer}>
                        {selectedCommit ? (
                          <View style={styles.commitDetailCard}>
                            <TouchableOpacity
                              onPress={() => setSelectedCommit(null)}
                              style={styles.backButton}
                            >
                              <Text style={styles.backButtonText}>← Back to file history</Text>
                            </TouchableOpacity>

                            <Text style={styles.commitDetailMsg}>
                              {selectedCommit.commit.message}
                            </Text>

                            <View style={styles.commitShaRow}>
                              <Text style={styles.shaBadge}>
                                {selectedCommit.sha.substring(0, 7)}
                              </Text>
                              <Text style={styles.commitAuthor}>
                                {selectedCommit.commit.author.name} ·{' '}
                                {formatLocalDateTime(selectedCommit.commit.author.date)}
                              </Text>
                            </View>

                            {selectedCommit.stats && (
                              <View style={styles.diffStatsRow}>
                                <Text style={styles.diffAdd}>
                                  +{selectedCommit.stats.additions}
                                </Text>
                                <Text style={styles.diffDel}>
                                  -{selectedCommit.stats.deletions}
                                </Text>
                                <Text style={styles.diffTotal}>
                                  {selectedCommit.stats.total} lines changed
                                </Text>
                              </View>
                            )}
                          </View>
                        ) : fileCommitsLoading ? (
                          <View style={styles.fileHistoryLoading}>
                            <ActivityIndicator size="small" color={colors.primary} />
                            <Text style={styles.fileHistoryLoadingText}>
                              Loading commit history for {viewingFile.name}...
                            </Text>
                          </View>
                        ) : fileCommits.length === 0 ? (
                          <View style={styles.emptyCard}>
                            <Text style={styles.emptyDetailText}>
                              No recent commits found touching "{viewingFile.name}".
                            </Text>
                          </View>
                        ) : (
                          <View style={styles.fileCommitsList}>
                            <View style={styles.fileHistoryBanner}>
                              <Text style={styles.fileHistoryBannerText}>
                                🕒 Commits modifying <Text style={{ fontWeight: '700', color: colors.textPrimary }}>{viewingFile.name}</Text> ({fileCommits.length})
                              </Text>
                            </View>
                            {fileCommits.map((c) => (
                              <TouchableOpacity
                                key={c.sha}
                                style={styles.commitItem}
                                onPress={() => setSelectedCommit(c)}
                                activeOpacity={0.7}
                              >
                                <View style={styles.commitHeaderRow}>
                                  <Text style={styles.commitShaBadge}>
                                    {c.sha ? c.sha.substring(0, 7) : ''}
                                  </Text>
                                  <Text style={styles.commitDate}>
                                    {c.commit?.author?.date ? formatRepoTimestamp(c.commit.author.date) : ''}
                                  </Text>
                                </View>
                                <Text style={styles.commitMessage} numberOfLines={2}>
                                  {c.commit?.message || 'No commit message'}
                                </Text>
                                <Text style={styles.commitAuthorLine}>
                                  by {c.commit?.author?.name || 'unknown'}
                                </Text>
                              </TouchableOpacity>
                            ))}
                          </View>
                        )}
                      </View>
                    ) : isBinaryFile(viewingFile, fileContent) ? (
                      <View style={styles.binaryCard}>
                        <Text style={styles.binaryIcon}>📦</Text>
                        <Text style={styles.binaryTitle}>{viewingFile.name}</Text>
                        <Text style={styles.binarySubtitle}>
                          Binary file ({viewingFile.size ? `${Math.round(viewingFile.size / 1024)} KB` : 'preview unavailable'}). Raw text preview cannot be rendered.
                        </Text>
                        <TouchableOpacity
                          style={styles.binaryOpenBtn}
                          onPress={() => {
                            const url = viewingFile.html_url || (repo ? `${repo.html_url}/blob/${selectedBranch}/${viewingFile.path}` : '');
                            if (url) Linking.openURL(url).catch(() => {});
                          }}
                          activeOpacity={0.7}
                        >
                          <Text style={styles.binaryOpenBtnText}>Open File in Browser ↗</Text>
                        </TouchableOpacity>
                      </View>
                    ) : (
                      <>
                        <View style={styles.codeSearchBar}>
                          <Text style={styles.codeSearchIcon}>🔍</Text>
                          <TextInput
                            style={styles.codeSearchInput}
                            placeholder="Search in this file..."
                            placeholderTextColor={colors.textMuted}
                            value={fileSearchQuery}
                            onChangeText={setFileSearchQuery}
                            autoCapitalize="none"
                            autoCorrect={false}
                          />
                          {fileSearchQuery ? (
                            <TouchableOpacity onPress={() => setFileSearchQuery('')}>
                              <Text style={styles.codeClearBtn}>✕</Text>
                            </TouchableOpacity>
                          ) : null}
                        </View>

                        <ScrollView
                          horizontal
                          showsHorizontalScrollIndicator={false}
                          style={styles.codeHorizontalScroll}
                        >
                          <View style={styles.codeEditorBox}>
                            {fileContent ? (
                              (() => {
                                const allLines = fileContent.split('\n');
                                const q = fileSearchQuery.trim().toLowerCase();
                                const isLarge = allLines.length > 1000;
                                const maxItems = 1000;

                                let displayItems: { line: string; idx: number }[] = [];
                                if (q) {
                                  for (let i = 0; i < allLines.length; i++) {
                                    if (allLines[i].toLowerCase().includes(q)) {
                                      displayItems.push({ line: allLines[i], idx: i });
                                      if (displayItems.length >= maxItems) break;
                                    }
                                  }
                                } else {
                                  displayItems = allLines.slice(0, maxItems).map((line, idx) => ({ line, idx }));
                                }

                                if (q && displayItems.length === 0) {
                                  return (
                                    <View style={{ padding: 16 }}>
                                      <Text style={styles.emptyDetailText}>
                                        No lines matching "{fileSearchQuery}".
                                      </Text>
                                    </View>
                                  );
                                }

                                return (
                                  <>
                                    {displayItems.map(({ line, idx }) => {
                                      const isMatched = q && line.toLowerCase().includes(q);
                                      return (
                                        <View
                                          key={idx}
                                          style={[
                                            styles.codeLineRow,
                                            isMatched && styles.codeLineRowMatched,
                                          ]}
                                        >
                                          <Text style={styles.codeLineNumber}>
                                            {idx + 1}
                                          </Text>
                                          <Text
                                            style={[
                                              styles.codeLineText,
                                              isMatched && styles.codeLineTextMatched,
                                            ]}
                                          >
                                            {(line || ' ').replace(/\0/g, '')}
                                          </Text>
                                        </View>
                                      );
                                    })}
                                    {isLarge && !q && (
                                      <View style={styles.codeTruncatedBanner}>
                                        <Text style={styles.codeTruncatedText}>
                                          ⚠️ Showing first 1,000 of {allLines.length} lines.
                                        </Text>
                                        <TouchableOpacity
                                          onPress={() => {
                                            const url = viewingFile.html_url || (repo ? `${repo.html_url}/blob/${selectedBranch}/${viewingFile.path}` : '');
                                            if (url) Linking.openURL(url).catch(() => {});
                                          }}
                                        >
                                          <Text style={styles.codeTruncatedLink}>
                                            Open full file in Browser ↗
                                          </Text>
                                        </TouchableOpacity>
                                      </View>
                                    )}
                                  </>
                                );
                              })()
                            ) : (
                              <Text style={styles.emptyDetailText}>
                                Empty file.
                              </Text>
                            )}
                          </View>
                        </ScrollView>
                      </>
                    )}
                  </View>
                ) : fileTree.length > 0 ? (
                  // Directory Tree
                  <View style={styles.treeContainer}>
                    {/* Code Tab Action Bar */}
                    <View style={styles.codeToolbar}>
                      <TouchableOpacity
                        style={styles.codeToolbarBtn}
                        onPress={() => {
                          setNewFileName('');
                          setNewFileContent('');
                          setNewFileCommitMsg('');
                          setNewFileModalVisible(true);
                        }}
                      >
                        <Text style={styles.codeToolbarBtnText}>➕ New File</Text>
                      </TouchableOpacity>

                      <TouchableOpacity
                        style={styles.codeToolbarBtn}
                        onPress={() => {
                          setBranchActionMode('list');
                          setBranchModalVisible(true);
                        }}
                      >
                        <Text style={styles.codeToolbarBtnText}>🌿 {selectedBranch} ▾</Text>
                      </TouchableOpacity>

                      <TouchableOpacity
                        style={[styles.codeToolbarBtn, styles.codeToolbarBtnPrimary]}
                        onPress={() => {
                          setPrHead(selectedBranch);
                          setPrBase(repo.default_branch || 'main');
                          setPrTitle('');
                          setPrBody('');
                          setPrModalVisible(true);
                        }}
                      >
                        <Text style={styles.codeToolbarBtnPrimaryText}>🔀 New PR</Text>
                      </TouchableOpacity>
                    </View>

                    {fileTree.length > 1 && (
                      <View style={styles.codeSearchBar}>
                        <Text style={styles.codeSearchIcon}>🔍</Text>
                        <TextInput
                          style={styles.codeSearchInput}
                          placeholder={`Filter ${fileTree.length} files in this folder...`}
                          placeholderTextColor={colors.textMuted}
                          value={codeFilterQuery}
                          onChangeText={setCodeFilterQuery}
                          autoCapitalize="none"
                          autoCorrect={false}
                        />
                        {codeFilterQuery ? (
                          <TouchableOpacity onPress={() => setCodeFilterQuery('')}>
                            <Text style={styles.codeClearBtn}>✕</Text>
                          </TouchableOpacity>
                        ) : null}
                      </View>
                    )}

                    {currentPath !== '' && (
                      <TouchableOpacity
                        style={styles.treeUpRow}
                        onPress={() => {
                          setCodeFilterQuery('');
                          navigateUp();
                        }}
                      >
                        <Text style={styles.treeIcon}>📁</Text>
                        <Text style={styles.treeUpText}>.. (Up one level)</Text>
                      </TouchableOpacity>
                    )}

                    {filteredFileTree.length === 0 && codeFilterQuery ? (
                      <View style={styles.emptyCard}>
                        <Text style={styles.emptyDetailText}>
                          No files matching "{codeFilterQuery}".
                        </Text>
                      </View>
                    ) : (
                      filteredFileTree.map((item, idx) => (
                        <TouchableOpacity
                          key={item.sha || item.path || idx}
                          style={styles.treeItemRow}
                          onPress={() => {
                            setCodeFilterQuery('');
                            item.type === 'dir'
                              ? navigateToDirectory(item.path)
                              : openFile(item);
                          }}
                        >
                          <Text style={styles.treeIcon}>
                            {item.type === 'dir' ? '📁' : '📄'}
                          </Text>
                          <Text style={styles.treeItemName}>{item.name}</Text>
                          {item.type === 'file' && item.size !== undefined && (
                            <Text style={styles.treeItemSize}>
                              {item.size > 1024
                                ? `${Math.round(item.size / 1024)}KB`
                                : `${item.size}B`}
                            </Text>
                          )}
                        </TouchableOpacity>
                      ))
                    )}
                  </View>
                ) : (
                  <View style={styles.emptyCard}>
                    <Text style={styles.emptyDetailText}>
                      No files found in branch "{selectedBranch}".
                    </Text>
                  </View>
                )}
              </View>
            )}

            {/* COMMITS TAB WITH PAGINATION */}
            {activeTab === 'commits' && (
              <View style={styles.commitsContainer}>
                {selectedCommit ? (
                  <View style={styles.commitDetailCard}>
                    <TouchableOpacity
                      onPress={handleBackAction}
                      style={styles.backButton}
                    >
                      <Text style={styles.backButtonText}>← Back to commits</Text>
                    </TouchableOpacity>

                    <Text style={styles.commitDetailMsg}>
                      {selectedCommit.commit.message}
                    </Text>

                    <View style={styles.commitShaRow}>
                      <Text style={styles.shaBadge}>
                        {selectedCommit.sha.substring(0, 7)}
                      </Text>
                      <Text style={styles.commitAuthor}>
                        {selectedCommit.commit.author.name} Â·{' '}
                        {formatLocalDateTime(selectedCommit.commit.author.date)}
                      </Text>
                    </View>

                    {selectedCommit.stats && (
                      <View style={styles.diffStatsRow}>
                        <Text style={styles.diffAdd}>
                          +{selectedCommit.stats.additions}
                        </Text>
                        <Text style={styles.diffDel}>
                          -{selectedCommit.stats.deletions}
                        </Text>
                        <Text style={styles.diffTotal}>
                          {selectedCommit.stats.total} lines changed
                        </Text>
                      </View>
                    )}
                  </View>
                ) : commits.length > 0 ? (
                  <>
                    {commits.map((c) => (
                      <TouchableOpacity
                        key={c.sha}
                        style={styles.commitItem}
                        onPress={() => setSelectedCommit(c)}
                        activeOpacity={0.7}
                      >
                        <View style={styles.commitHeaderRow}>
                          <Text style={styles.commitShaBadge}>
                            {c.sha ? c.sha.substring(0, 7) : ''}
                          </Text>
                          <Text style={styles.commitDate}>
                            {c.commit?.author?.date ? formatRepoTimestamp(c.commit.author.date) : ''}
                          </Text>
                        </View>
                        <Text style={styles.commitMessage} numberOfLines={2}>
                          {c.commit?.message || 'No commit message'}
                        </Text>
                        <Text style={styles.commitAuthorLine}>
                          by {c.commit?.author?.name || 'unknown'}
                        </Text>
                      </TouchableOpacity>
                    ))}

                    {(hasMoreCommits || commitsPage > 1) && (
                      <PaginationControl
                        page={commitsPage}
                        hasNext={hasMoreCommits}
                        hasPrev={commitsPage > 1}
                        loading={loadingMoreCommits}
                        onPageChange={goToCommitsPage}
                      />
                    )}
                  </>
                ) : (
                  <View style={styles.emptyCard}>
                    <Text style={styles.emptyDetailText}>
                      No commits found in branch "{selectedBranch}".
                    </Text>
                  </View>
                )}
              </View>
            )}

            {/* ISSUES & PRs TAB WITH PAGINATION */}
            {activeTab === 'issues' && (
              <View style={styles.issuesContainer}>
                {/* Sub filter (Scrollable so chips never get squished) */}
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.issueFilterRow}
                >
                  <TouchableOpacity
                    style={[
                      styles.filterChip,
                      issueFilter === 'all' && styles.filterChipActive,
                    ]}
                    onPress={() => setIssueFilter('all')}
                  >
                    <Text
                      style={[
                        styles.filterChipText,
                        issueFilter === 'all' && styles.filterChipTextActive,
                      ]}
                    >
                      All
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[
                      styles.filterChip,
                      issueFilter === 'open' && styles.filterChipActive,
                    ]}
                    onPress={() => setIssueFilter('open')}
                  >
                    <Text
                      style={[
                        styles.filterChipText,
                        issueFilter === 'open' && styles.filterChipTextActive,
                      ]}
                    >
                      Open
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[
                      styles.filterChip,
                      issueFilter === 'closed' && styles.filterChipActive,
                    ]}
                    onPress={() => setIssueFilter('closed')}
                  >
                    <Text
                      style={[
                        styles.filterChipText,
                        issueFilter === 'closed' && styles.filterChipTextActive,
                      ]}
                    >
                      Closed
                    </Text>
                  </TouchableOpacity>
                </ScrollView>

                {/* PR Section */}
                <Text style={styles.sectionHeader}>Pull Requests ({prs.length})</Text>
                {prs.length > 0 ? (
                  prs
                    .filter((p) => issueFilter === 'all' || p.state === issueFilter)
                    .map((p) => (
                      <View key={p.id} style={styles.issueCard}>
                        <View style={styles.issueHeaderRow}>
                          <View style={styles.stateBadgePR}>
                            <Text style={styles.stateBadgeText}>🔀 #{p.number}</Text>
                          </View>
                          <Text style={styles.issueDate}>
                            {formatRepoTimestamp(p.created_at)}
                          </Text>
                        </View>
                        <Text style={styles.issueTitle}>{p.title}</Text>
                        {p.body && (
                          <TouchableOpacity
                            onPress={() => toggleIssueExpand(p.id)}
                            activeOpacity={0.7}
                            style={styles.expandableTextContainer}
                          >
                            <Text
                              style={styles.issueBody}
                              numberOfLines={expandedIssues[p.id] ? undefined : 2}
                            >
                              {p.body}
                            </Text>
                            {(p.body.split('\n').length > 2 || p.body.length > 90) && (
                              <Text style={[styles.expandToggleText, { color: colors.primary }]}>
                                {expandedIssues[p.id] ? '▲ Show less' : '▼ Show full description'}
                              </Text>
                            )}
                          </TouchableOpacity>
                        )}
                        {p.additions !== undefined && (
                          <View style={styles.diffPills}>
                            <Text style={styles.diffAdd}>+{p.additions}</Text>
                            <Text style={styles.diffDel}>-{p.deletions}</Text>
                          </View>
                        )}

                        <TouchableOpacity
                          style={styles.discussionButton}
                          onPress={() => {
                            setSelectedIssueForComments({
                              number: p.number,
                              title: p.title,
                              type: 'pr',
                              state: p.state,
                            });
                            loadIssueComments(p.number);
                          }}
                          activeOpacity={0.7}
                        >
                          <Text style={styles.discussionButtonText}>
                            💬 Discussion & Comments ({p.comments || 0}) ↗
                          </Text>
                        </TouchableOpacity>
                      </View>
                    ))
                ) : (
                  <Text style={styles.emptySubText}>No pull requests found.</Text>
                )}

                {/* Issues Section */}
                <Text style={[styles.sectionHeader, { marginTop: Spacing.lg }]}>
                  Issues ({issues.length})
                </Text>
                {issues.length > 0 ? (
                  issues
                    .filter((i) => issueFilter === 'all' || i.state === issueFilter)
                    .map((i) => (
                      <View key={i.id} style={styles.issueCard}>
                        <View style={styles.issueHeaderRow}>
                          <View
                            style={[
                              styles.stateBadgeIssue,
                              i.state === 'closed' && styles.stateBadgeClosed,
                            ]}
                          >
                            <Text style={styles.stateBadgeText}>
                              {i.state === 'open' ? '🟢' : '🟣'} #{i.number}
                            </Text>
                          </View>
                          <Text style={styles.issueDate}>
                            {formatRepoTimestamp(i.created_at)}
                          </Text>
                        </View>
                        <Text style={styles.issueTitle}>{i.title}</Text>
                        {i.body && (
                          <TouchableOpacity
                            onPress={() => toggleIssueExpand(i.id)}
                            activeOpacity={0.7}
                            style={styles.expandableTextContainer}
                          >
                            <Text
                              style={styles.issueBody}
                              numberOfLines={expandedIssues[i.id] ? undefined : 2}
                            >
                              {i.body}
                            </Text>
                            {(i.body.split('\n').length > 2 || i.body.length > 90) && (
                              <Text style={[styles.expandToggleText, { color: colors.primary }]}>
                                {expandedIssues[i.id] ? '▲ Show less' : '▼ Show full description'}
                              </Text>
                            )}
                          </TouchableOpacity>
                        )}

                        <TouchableOpacity
                          style={styles.discussionButton}
                          onPress={() => {
                            setSelectedIssueForComments({
                              number: i.number,
                              title: i.title,
                              type: 'issue',
                              state: i.state,
                            });
                            loadIssueComments(i.number);
                          }}
                          activeOpacity={0.7}
                        >
                          <Text style={styles.discussionButtonText}>
                            💬 Discussion & Comments ({i.comments || 0}) ↗
                          </Text>
                        </TouchableOpacity>
                      </View>
                    ))
                ) : (
                  <Text style={styles.emptySubText}>No issues found.</Text>
                )}

                {/* Pagination for Issues & PRs */}
                {(hasMoreIssues || issuesPage > 1) && (
                  <PaginationControl
                    page={issuesPage}
                    hasNext={hasMoreIssues}
                    hasPrev={issuesPage > 1}
                    loading={loadingMoreIssues}
                    onPageChange={goToIssuesPage}
                  />
                )}
              </View>
            )}

            {/* ACTIONS CI TAB WITH PAGINATION */}
            {activeTab === 'actions' && (
              <View style={styles.actionsContainer}>
                {workflowRuns.length > 0 ? (
                  <>
                    {workflowRuns.map((r) => (
                      <View key={r.id} style={styles.workflowCard}>
                        <View style={styles.workflowHeader}>
                          <View style={styles.conclusionBadge}>
                            <Text style={styles.conclusionIcon}>
                              {r.conclusion === 'success'
                                ? '✅'
                                : r.conclusion === 'failure'
                                ? '❌'
                                : '⏳'}
                            </Text>
                            <Text style={styles.workflowName}>{r.name}</Text>
                          </View>
                          <Text style={styles.runNumber}>#{r.run_number}</Text>
                        </View>

                        <View style={styles.workflowMetaRow}>
                          <Text style={styles.workflowBranch}>🌿 {r.head_branch}</Text>
                          <Text style={styles.workflowSha}>{r.head_sha.substring(0, 7)}</Text>
                          <Text style={styles.workflowDate}>
                            {formatRepoTimestamp(r.created_at)}
                          </Text>
                        </View>
                      </View>
                    ))}

                    {(hasMoreRuns || runsPage > 1) && (
                      <PaginationControl
                        page={runsPage}
                        hasNext={hasMoreRuns}
                        hasPrev={runsPage > 1}
                        loading={loadingMoreRuns}
                        onPageChange={goToWorkflowRunsPage}
                      />
                    )}
                  </>
                ) : (
                  <View style={styles.emptyCard}>
                    <Text style={styles.emptyDetailText}>
                      No CI/CD pipeline runs found for this repository.
                    </Text>
                  </View>
                )}
              </View>
            )}

            {/* RELEASES & ASSETS TAB WITH PAGINATION */}
            {activeTab === 'releases' && (
              <View style={styles.releasesContainer}>
                {releases.length > 0 ? (
                  <>
                    {releases.map((rel) => (
                      <View key={rel.id} style={styles.releaseCard}>
                        <View style={styles.releaseHeader}>
                          <View style={styles.tagBadge}>
                            <Text style={styles.tagBadgeText}>🏷️ {rel.tag_name}</Text>
                          </View>
                          {rel.prerelease && (
                            <View style={styles.prereleaseBadge}>
                              <Text style={styles.prereleaseText}>Pre-release</Text>
                            </View>
                          )}
                          <Text style={styles.releaseDate}>
                            {formatLocalDateTime(rel.published_at)}
                          </Text>
                        </View>

                        <Text style={styles.releaseTitle}>
                          {rel.name || rel.tag_name}
                        </Text>

                        {rel.body && (
                          <TouchableOpacity
                            onPress={() => toggleReleaseExpand(rel.id)}
                            activeOpacity={0.7}
                            style={styles.expandableTextContainer}
                          >
                            <Text
                              style={styles.releaseBody}
                              numberOfLines={expandedReleases[rel.id] ? undefined : 4}
                            >
                              {rel.body}
                            </Text>
                            {(rel.body.split('\n').length > 4 || rel.body.length > 180) && (
                              <Text style={[styles.expandToggleText, { color: colors.primary }]}>
                                {expandedReleases[rel.id] ? '▲ Show less' : '▼ Show full release notes'}
                              </Text>
                            )}
                          </TouchableOpacity>
                        )}

                        {/* Assets Section */}
                        {rel.assets && rel.assets.length > 0 && (
                          <View style={styles.assetsSection}>
                            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 4 }}>
                              <Ionicons name="cube-outline" size={14} color={colors.textPrimary} />
                              <Text style={[styles.assetsTitle, { marginBottom: 0 }]}>
                                Assets ({rel.assets.length})
                              </Text>
                            </View>
                            {rel.assets.map((asset) => {
                              const isApk =
                                asset.name.toLowerCase().endsWith('.apk') &&
                                Platform.OS === 'android' &&
                                ApkInstaller.isAvailable();
                              const isInstalling = installingAssetId === asset.id;

                              return (
                                <TouchableOpacity
                                  key={asset.id}
                                  style={styles.assetRow}
                                  onPress={() => handleReleaseAssetPress(asset)}
                                  activeOpacity={0.7}
                                  disabled={installingAssetId !== null}
                                >
                                  <Ionicons
                                    name={isApk ? 'logo-android' : 'document-outline'}
                                    size={15}
                                    color={isApk ? '#10B981' : colors.textSecondary}
                                    style={{ marginRight: 8 }}
                                  />
                                  <Text style={styles.assetName} numberOfLines={1}>
                                    {asset.name}
                                  </Text>
                                  <Text style={styles.assetSize}>
                                    {asset.size > 1048576
                                      ? `${(asset.size / 1048576).toFixed(1)} MB`
                                      : `${Math.round(asset.size / 1024)} KB`}
                                  </Text>
                                  {isApk && (
                                    <View style={styles.assetInstallBadge}>
                                      {isInstalling ? (
                                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                                          <ActivityIndicator size="small" color={colors.primary} />
                                          <Text style={styles.assetInstallBadgeText}>
                                            {apkInstallProgress !== null ? `${apkInstallProgress}%` : '...'}
                                          </Text>
                                        </View>
                                      ) : (
                                        <Text style={styles.assetInstallBadgeText}>Install</Text>
                                      )}
                                    </View>
                                  )}
                                </TouchableOpacity>
                              );
                            })}
                          </View>
                        )}
                      </View>
                    ))}

                    {(hasMoreReleases || releasesPage > 1) && (
                      <PaginationControl
                        page={releasesPage}
                        hasNext={hasMoreReleases}
                        hasPrev={releasesPage > 1}
                        loading={loadingMoreReleases}
                        onPageChange={goToReleasesPage}
                      />
                    )}
                  </>
                ) : (
                  <View style={styles.emptyCard}>
                    <Text style={styles.emptyDetailText}>
                      No official releases found for this repository.
                    </Text>
                  </View>
                )}
              </View>
            )}

            {/* INSIGHTS TAB: LANGUAGES & CONTRIBUTORS */}
            {activeTab === 'insights' && (
              <View style={styles.insightsContainer}>
                {/* Language Breakdown */}
                <View style={styles.insightSectionCard}>
                  <Text style={styles.sectionHeader}>Languages Breakdown</Text>
                  {languageList.length > 0 ? (
                    <>
                      {/* Proportional Multi-Segment Progress Bar */}
                      <View style={styles.langBarContainer}>
                        {languageList.map((l) => (
                          <View
                            key={l.name}
                            style={[
                              styles.langBarSegment,
                              {
                                flex: l.percentage,
                                backgroundColor: l.color,
                              },
                            ]}
                          />
                        ))}
                      </View>

                      {/* Language Legend Grid */}
                      <View style={styles.langLegendGrid}>
                        {languageList.map((l) => (
                          <View key={l.name} style={styles.langLegendItem}>
                            <View
                              style={[
                                styles.langLegendDot,
                                { backgroundColor: l.color },
                              ]}
                            />
                            <Text style={styles.langLegendName}>{l.name}</Text>
                            <Text style={styles.langLegendPercent}>
                              {l.percentage.toFixed(1)}%
                            </Text>
                          </View>
                        ))}
                      </View>
                    </>
                  ) : (
                    <Text style={styles.emptyDetailText}>
                      No language metrics available.
                    </Text>
                  )}
                </View>

                {/* Contributor Leaderboard */}
                <View style={styles.insightSectionCard}>
                  <Text style={styles.sectionHeader}>
                    Contributors ({contributors.length})
                  </Text>
                  {contributors.length > 0 ? (
                    contributors.map((c, idx) => (
                      <View key={c.id} style={styles.contributorRow}>
                        <View style={styles.rankBadge}>
                          <Text style={styles.rankText}>#{idx + 1}</Text>
                        </View>
                        <Text style={styles.contributorName}>@{c.login}</Text>
                        <View style={styles.contributorCountBadge}>
                          <Text style={styles.contributorCountText}>
                            {c.contributions} {c.contributions === 1 ? 'commit' : 'commits'}
                          </Text>
                        </View>
                      </View>
                    ))
                  ) : (
                    <Text style={styles.emptyDetailText}>
                      No contributors recorded.
                    </Text>
                  )}
                </View>
              </View>
            )}
          </ScrollView>
        )}

        {/* Branch Management Modal */}
        <Modal
          visible={branchModalVisible}
          animationType="fade"
          transparent
          onRequestClose={() => {
            setBranchModalVisible(false);
            setBranchActionMode('list');
          }}
        >
          <View style={styles.modalOverlay}>
            <View style={styles.branchModalCard}>
              <View style={styles.branchModalHeader}>
                <Text style={styles.branchModalTitle}>🌿 Branch Management</Text>
                <TouchableOpacity
                  onPress={() => {
                    setBranchModalVisible(false);
                    setBranchActionMode('list');
                  }}
                  style={styles.branchModalClose}
                >
                  <Text style={styles.branchModalCloseText}>✕</Text>
                </TouchableOpacity>
              </View>

              {/* Mode switch tabs */}
              <View style={styles.branchModeTabs}>
                <TouchableOpacity
                  style={[styles.branchModeTab, branchActionMode === 'list' && styles.branchModeTabActive]}
                  onPress={() => setBranchActionMode('list')}
                >
                  <Text style={[styles.branchModeTabText, branchActionMode === 'list' && styles.branchModeTabTextActive]}>
                    Branches ({branches.length})
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.branchModeTab, branchActionMode === 'create' && styles.branchModeTabActive]}
                  onPress={() => setBranchActionMode('create')}
                >
                  <Text style={[styles.branchModeTabText, branchActionMode === 'create' && styles.branchModeTabTextActive]}>
                    ➕ New
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.branchModeTab, branchActionMode === 'merge' && styles.branchModeTabActive]}
                  onPress={() => {
                    setMergeBranchBase(selectedBranch);
                    setMergeBranchHead(branches.find((b) => b.name !== selectedBranch)?.name || '');
                    setBranchActionMode('merge');
                  }}
                >
                  <Text style={[styles.branchModeTabText, branchActionMode === 'merge' && styles.branchModeTabTextActive]}>
                    🔀 Merge
                  </Text>
                </TouchableOpacity>
              </View>

              {branchActionMode === 'list' && (
                <FlatList
                  data={branches}
                  keyExtractor={(item) => item.name}
                  style={styles.branchList}
                  renderItem={({ item }) => {
                    const isCurrent = item.name === selectedBranch;
                    return (
                      <View
                        style={[
                          styles.branchItem,
                          isCurrent && styles.branchItemActive,
                        ]}
                      >
                        <TouchableOpacity
                          style={styles.branchItemMain}
                          onPress={() => handleSelectBranch(item.name)}
                        >
                          <Text style={styles.branchItemIcon}>🌿</Text>
                          <Text
                            style={[
                              styles.branchItemText,
                              isCurrent && styles.branchItemTextActive,
                            ]}
                          >
                            {item.name}
                          </Text>
                          {item.protected && (
                            <View style={styles.protectedBadge}>
                              <Text style={styles.protectedText}>protected</Text>
                            </View>
                          )}
                          {isCurrent && <Text style={styles.checkIcon}>✓</Text>}
                        </TouchableOpacity>

                        {!isCurrent && (
                          <TouchableOpacity
                            style={styles.branchDeleteBtn}
                            onPress={() => {
                              showDialog({
                                title: 'Delete Branch',
                                message: `Permanently delete branch "${item.name}" from remote?`,
                                icon: '🗑️',
                                type: 'danger',
                                buttons: [
                                  { text: 'Cancel', onPress: hideDialog },
                                  {
                                    text: 'Delete',
                                    style: 'destructive',
                                    onPress: async () => {
                                      hideDialog();
                                      setBranchActionLoading(true);
                                      const [owner, name] = getRepoOwnerAndName();
                                      const res = await GitHubApiService.deleteBranch(owner, name, item.name);
                                      setBranchActionLoading(false);
                                      if (res.success) {
                                        await refreshBranches();
                                        showDialog({
                                          title: 'Branch Deleted 🗑️',
                                          message: `Branch "${item.name}" was deleted.`,
                                          type: 'success',
                                          buttons: [{ text: 'OK', onPress: hideDialog }],
                                        });
                                      } else {
                                        showDialog({
                                          title: 'Delete Failed',
                                          message: res.message || 'Could not delete branch.',
                                          type: 'danger',
                                          buttons: [{ text: 'OK', onPress: hideDialog }],
                                        });
                                      }
                                    },
                                  },
                                ],
                              });
                            }}
                          >
                            <Text style={styles.branchDeleteBtnText}>🗑️</Text>
                          </TouchableOpacity>
                        )}
                      </View>
                    );
                  }}
                  ListEmptyComponent={
                    <View style={styles.emptyCard}>
                      <Text style={styles.emptyDetailText}>
                        No alternate branches found.
                      </Text>
                    </View>
                  }
                />
              )}

              {branchActionMode === 'create' && (
                <View style={styles.branchActionForm}>
                  <Text style={styles.branchFormLabel}>NEW BRANCH NAME</Text>
                  <TextInput
                    style={styles.branchInput}
                    placeholder="e.g. feature/my-cool-update"
                    placeholderTextColor={colors.textMuted}
                    value={newBranchName}
                    onChangeText={setNewBranchName}
                    autoCapitalize="none"
                    autoCorrect={false}
                  />
                  <Text style={styles.branchFormSubtext}>
                    Base: Branch will be created from <Text style={{ fontWeight: '700', color: colors.primary }}>{selectedBranch}</Text>
                  </Text>
                  <TouchableOpacity
                    style={[styles.branchSubmitBtn, (!newBranchName.trim() || branchActionLoading) && styles.btnDisabled]}
                    onPress={handleCreateBranch}
                    disabled={!newBranchName.trim() || branchActionLoading}
                  >
                    {branchActionLoading ? (
                      <ActivityIndicator size="small" color="#fff" />
                    ) : (
                      <Text style={styles.branchSubmitBtnText}>Create Branch 🚀</Text>
                    )}
                  </TouchableOpacity>
                </View>
              )}

              {branchActionMode === 'merge' && (
                <View style={styles.branchActionForm}>
                  <Text style={styles.branchFormLabel}>HEAD (SOURCE BRANCH)</Text>
                  <TextInput
                    style={styles.branchInput}
                    placeholder="Branch with changes (e.g. feature/foo)"
                    placeholderTextColor={colors.textMuted}
                    value={mergeBranchHead}
                    onChangeText={setMergeBranchHead}
                    autoCapitalize="none"
                    autoCorrect={false}
                  />

                  <Text style={[styles.branchFormLabel, { marginTop: 12 }]}>BASE (TARGET BRANCH)</Text>
                  <TextInput
                    style={styles.branchInput}
                    placeholder="Branch to receive changes (e.g. main)"
                    placeholderTextColor={colors.textMuted}
                    value={mergeBranchBase}
                    onChangeText={setMergeBranchBase}
                    autoCapitalize="none"
                    autoCorrect={false}
                  />

                  <Text style={[styles.branchFormLabel, { marginTop: 12 }]}>COMMIT MESSAGE (OPTIONAL)</Text>
                  <TextInput
                    style={styles.branchInput}
                    placeholder={`Merge ${mergeBranchHead || 'feature'} into ${mergeBranchBase || 'main'}`}
                    placeholderTextColor={colors.textMuted}
                    value={mergeCommitMsg}
                    onChangeText={setMergeCommitMsg}
                    autoCapitalize="none"
                    autoCorrect={false}
                  />

                  <TouchableOpacity
                    style={[styles.branchSubmitBtn, (!mergeBranchHead.trim() || !mergeBranchBase.trim() || branchActionLoading) && styles.btnDisabled]}
                    onPress={handleMergeBranch}
                    disabled={!mergeBranchHead.trim() || !mergeBranchBase.trim() || branchActionLoading}
                  >
                    {branchActionLoading ? (
                      <ActivityIndicator size="small" color="#fff" />
                    ) : (
                      <Text style={styles.branchSubmitBtnText}>Merge Branches 🔀</Text>
                    )}
                  </TouchableOpacity>
                </View>
              )}
            </View>
          </View>
        </Modal>

        {/* Pull Request / Merge Request Modal */}
        <Modal
          visible={prModalVisible}
          animationType="fade"
          transparent
          onRequestClose={() => setPrModalVisible(false)}
        >
          <View style={styles.modalOverlay}>
            <View style={[styles.branchModalCard, { maxHeight: '85%' }]}>
              <View style={styles.branchModalHeader}>
                <Text style={styles.branchModalTitle}>🔀 Create Pull Request</Text>
                <TouchableOpacity
                  onPress={() => setPrModalVisible(false)}
                  style={styles.branchModalClose}
                >
                  <Text style={styles.branchModalCloseText}>✕</Text>
                </TouchableOpacity>
              </View>

              <ScrollView style={{ padding: Spacing.md }}>
                <Text style={styles.branchFormLabel}>HEAD (SOURCE BRANCH)</Text>
                <TextInput
                  style={styles.branchInput}
                  value={prHead}
                  onChangeText={setPrHead}
                  placeholder="e.g. feature-branch"
                  placeholderTextColor={colors.textMuted}
                  autoCapitalize="none"
                  autoCorrect={false}
                />

                <Text style={[styles.branchFormLabel, { marginTop: 12 }]}>BASE (TARGET BRANCH)</Text>
                <TextInput
                  style={styles.branchInput}
                  value={prBase}
                  onChangeText={setPrBase}
                  placeholder="e.g. main"
                  placeholderTextColor={colors.textMuted}
                  autoCapitalize="none"
                  autoCorrect={false}
                />

                <Text style={[styles.branchFormLabel, { marginTop: 12 }]}>TITLE *</Text>
                <TextInput
                  style={styles.branchInput}
                  value={prTitle}
                  onChangeText={setPrTitle}
                  placeholder="e.g. Add in-app code editor & branch controls"
                  placeholderTextColor={colors.textMuted}
                />

                <Text style={[styles.branchFormLabel, { marginTop: 12 }]}>DESCRIPTION</Text>
                <TextInput
                  style={[styles.branchInput, { minHeight: 80, textAlignVertical: 'top' }]}
                  value={prBody}
                  onChangeText={setPrBody}
                  placeholder="Describe your changes..."
                  placeholderTextColor={colors.textMuted}
                  multiline
                />

                <TouchableOpacity
                  style={[styles.branchSubmitBtn, (!prTitle.trim() || isPrCreating) && styles.btnDisabled, { marginVertical: 16 }]}
                  onPress={handleCreatePR}
                  disabled={!prTitle.trim() || isPrCreating}
                >
                  {isPrCreating ? (
                    <ActivityIndicator size="small" color="#fff" />
                  ) : (
                    <Text style={styles.branchSubmitBtnText}>Submit Pull Request 🚀</Text>
                  )}
                </TouchableOpacity>
              </ScrollView>
            </View>
          </View>
        </Modal>

        {/* New File Creation Modal */}
        <Modal
          visible={newFileModalVisible}
          animationType="fade"
          transparent
          onRequestClose={() => setNewFileModalVisible(false)}
        >
          <View style={styles.modalOverlay}>
            <View style={[styles.branchModalCard, { maxHeight: '90%' }]}>
              <View style={styles.branchModalHeader}>
                <Text style={styles.branchModalTitle}>➕ Create New File</Text>
                <TouchableOpacity
                  onPress={() => setNewFileModalVisible(false)}
                  style={styles.branchModalClose}
                >
                  <Text style={styles.branchModalCloseText}>✕</Text>
                </TouchableOpacity>
              </View>

              <ScrollView style={{ padding: Spacing.md }}>
                <Text style={styles.branchFormLabel}>FILE PATH & NAME *</Text>
                <TextInput
                  style={styles.branchInput}
                  value={newFileName}
                  onChangeText={setNewFileName}
                  placeholder="e.g. src/index.ts or README.md"
                  placeholderTextColor={colors.textMuted}
                  autoCapitalize="none"
                  autoCorrect={false}
                />

                <Text style={[styles.branchFormLabel, { marginTop: 12 }]}>COMMIT MESSAGE</Text>
                <TextInput
                  style={styles.branchInput}
                  value={newFileCommitMsg}
                  onChangeText={setNewFileCommitMsg}
                  placeholder={`Add ${newFileName || 'file'}`}
                  placeholderTextColor={colors.textMuted}
                />

                <Text style={[styles.branchFormLabel, { marginTop: 12, marginBottom: 6 }]}>
                  INITIAL FILE CONTENT (CODE EDITOR)
                </Text>
                <View style={{ height: 200, borderWidth: 1, borderColor: colors.cardBorder, borderRadius: 8, overflow: 'hidden' }}>
                  <CodeEditorWebView
                    key={newFileName || 'newfile'}
                    value={newFileContent}
                    onChange={setNewFileContent}
                    language={newFileName.split('.').pop()}
                    isDark={colors.background === '#1e1e2e' || colors.background === '#0d1117' || (colors.background || '').startsWith('#0') || (colors.background || '').startsWith('#1')}
                  />
                </View>

                <TouchableOpacity
                  style={[styles.branchSubmitBtn, (!newFileName.trim() || isCreatingFile) && styles.btnDisabled, { marginVertical: 16 }]}
                  onPress={handleCreateNewFile}
                  disabled={!newFileName.trim() || isCreatingFile}
                >
                  {isCreatingFile ? (
                    <ActivityIndicator size="small" color="#fff" />
                  ) : (
                    <Text style={styles.branchSubmitBtnText}>Commit New File 🚀</Text>
                  )}
                </TouchableOpacity>
              </ScrollView>
            </View>
          </View>
        </Modal>

        {/* GitHub-Style Delete Safety Modal */}
        <Modal
          visible={safetyModalVisible}
          animationType="fade"
          transparent
          onRequestClose={() => {
            if (!isDeletingRepo) setSafetyModalVisible(false);
          }}
        >
          <View style={styles.safetyModalOverlay}>
            <View style={styles.safetyModalCard}>
              <View style={styles.safetyModalHeader}>
                <Text style={styles.safetyModalTitle}>⚠️ Delete repository</Text>
                <TouchableOpacity
                  onPress={() => setSafetyModalVisible(false)}
                  disabled={isDeletingRepo}
                  style={styles.safetyCloseBtn}
                >
                  <Text style={styles.safetyCloseText}>✕</Text>
                </TouchableOpacity>
              </View>

              <View style={styles.safetyWarningBox}>
                <Text style={styles.safetyWarningTitle}>
                  Unexpected bad things will happen if you don't read this!
                </Text>
                <Text style={styles.safetyWarningDesc}>
                  This action <Text style={{ fontWeight: 'bold' }}>cannot</Text> be undone. This will permanently delete the <Text style={{ fontFamily: 'monospace', color: colors.ruby }}>{repo?.full_name}</Text> repository, wiki, issues, comments, packages, secrets, and remove all collaborator associations.
                </Text>
              </View>

              <Text style={styles.safetyPromptLabel}>
                To confirm, type <Text style={styles.safetyPromptTarget}>{repo?.full_name}</Text> in the box below:
              </Text>

              <TextInput
                style={[
                  styles.safetyInput,
                  isSafetyMatched && styles.safetyInputMatched,
                ]}
                value={deleteInputText}
                onChangeText={setDeleteInputText}
                placeholder={repo?.full_name}
                placeholderTextColor={colors.textMuted}
                autoCapitalize="none"
                autoCorrect={false}
                editable={!isDeletingRepo}
              />

              <TouchableOpacity
                style={[
                  styles.safetyDeleteBtn,
                  (!isSafetyMatched || isDeletingRepo) && styles.safetyDeleteBtnDisabled,
                ]}
                onPress={handleExecuteDelete}
                disabled={!isSafetyMatched || isDeletingRepo}
                activeOpacity={0.8}
              >
                {isDeletingRepo ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Text style={styles.safetyDeleteBtnText}>
                    I understand the consequences, delete this repository
                  </Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </Modal>

        {/* Mobile Git Commit & Push Modal */}
        <Modal
          visible={commitModalVisible}
          animationType="fade"
          transparent
          onRequestClose={() => {
            if (!isPushing) setCommitModalVisible(false);
          }}
        >
          <View style={styles.commitModalOverlay}>
            <View style={styles.commitModalCard}>
              <View style={styles.commitModalHeader}>
                <View style={styles.commitModalHeaderTitleRow}>
                  <Text style={styles.commitModalHeaderIcon}>🚀</Text>
                  <Text style={styles.commitModalTitle}>Commit & Push Changes</Text>
                </View>
                <TouchableOpacity
                  onPress={() => setCommitModalVisible(false)}
                  disabled={isPushing}
                  style={styles.safetyCloseBtn}
                >
                  <Text style={styles.safetyCloseText}>✕</Text>
                </TouchableOpacity>
              </View>

              <View style={styles.commitTargetCard}>
                <Text style={styles.commitTargetPath} numberOfLines={1}>
                  📄 {viewingFile?.path}
                </Text>
                <View style={styles.commitBranchRow}>
                  <Text style={styles.commitBranchLabel}>Target Branch:</Text>
                  <View style={styles.commitBranchBadge}>
                    <Text style={styles.commitBranchBadgeText}>🌿 {selectedBranch}</Text>
                  </View>
                </View>
              </View>

              {/* Pre-Commit Diff Summary & Review */}
              <View style={styles.diffPreviewContainer}>
                <TouchableOpacity
                  style={styles.diffSummaryHeader}
                  onPress={() => setShowDiffInCommitModal((prev) => !prev)}
                  activeOpacity={0.7}
                >
                  <View style={styles.diffPills}>
                    <Text style={styles.diffAdd}>+{commitDiffAdditions}</Text>
                    <Text style={styles.diffDel}>-{commitDiffDeletions}</Text>
                  </View>
                  <Text style={styles.diffReviewToggleText}>
                    {showDiffInCommitModal ? '▲ Hide Line Diff' : '▼ Review Line Diff'}
                  </Text>
                </TouchableOpacity>

                {showDiffInCommitModal && (
                  <ScrollView
                    style={styles.diffLinesScrollView}
                    nestedScrollEnabled
                    showsVerticalScrollIndicator
                  >
                    {commitDiffLines.length === 0 ? (
                      <Text style={styles.diffEmptyText}>No line changes detected</Text>
                    ) : (
                      commitDiffLines.slice(0, 35).map((l, idx) => (
                        <View
                          key={idx}
                          style={[
                            styles.diffLineRow,
                            l.type === 'add' ? styles.diffLineRowAdd : styles.diffLineRowDel,
                          ]}
                        >
                          <Text
                            style={[
                              styles.diffLinePrefix,
                              l.type === 'add' ? styles.diffPrefixAdd : styles.diffPrefixDel,
                            ]}
                          >
                            {l.type === 'add' ? '+' : '-'}
                          </Text>
                          <Text
                            style={[
                              styles.diffLineContent,
                              l.type === 'add' ? styles.diffContentAdd : styles.diffContentDel,
                            ]}
                            numberOfLines={2}
                          >
                            {l.text || ' '}
                          </Text>
                        </View>
                      ))
                    )}
                    {commitDiffLines.length > 35 && (
                      <Text style={styles.diffMoreText}>
                        ... and {commitDiffLines.length - 35} more changed lines
                      </Text>
                    )}
                  </ScrollView>
                )}
              </View>

              <Text style={styles.commitInputLabel}>Commit Message *</Text>
              <TextInput
                style={styles.commitMessageInput}
                value={commitMessage}
                onChangeText={setCommitMessage}
                placeholder={`Update ${viewingFile?.name || 'file'}`}
                placeholderTextColor={colors.textMuted}
                autoCapitalize="sentences"
                editable={!isPushing}
              />

              <Text style={styles.commitInputLabel}>Extended Description (Optional)</Text>
              <TextInput
                style={styles.commitDescInput}
                value={commitDescription}
                onChangeText={setCommitDescription}
                placeholder="Add an optional extended description..."
                placeholderTextColor={colors.textMuted}
                multiline
                numberOfLines={3}
                textAlignVertical="top"
                editable={!isPushing}
              />

              <View style={styles.commitWarningBox}>
                <Text style={styles.commitWarningText}>
                  ⚡ Pushing directly creates a new git commit on <Text style={{ fontWeight: 'bold' }}>{selectedBranch}</Text>.
                </Text>
              </View>

              <View style={styles.commitModalActions}>
                <TouchableOpacity
                  style={styles.commitCancelBtn}
                  onPress={() => setCommitModalVisible(false)}
                  disabled={isPushing}
                  activeOpacity={0.7}
                >
                  <Text style={styles.commitCancelBtnText}>Cancel</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[
                    styles.commitSubmitBtn,
                    (!commitMessage.trim() || isPushing) && styles.commitSubmitBtnDisabled,
                  ]}
                  onPress={handleCommitAndPush}
                  disabled={!commitMessage.trim() || isPushing}
                  activeOpacity={0.8}
                >
                  {isPushing ? (
                    <ActivityIndicator size="small" color="#FFFFFF" />
                  ) : (
                    <Text style={styles.commitSubmitBtnText}>Commit & Push 🚀</Text>
                  )}
                </TouchableOpacity>
              </View>
            </View>
          </View>
        </Modal>

        {/* Mobile Git Delete File Modal */}
        <Modal
          visible={deleteFileModalVisible}
          animationType="fade"
          transparent
          onRequestClose={() => {
            if (!isDeletingFile) setDeleteFileModalVisible(false);
          }}
        >
          <View style={styles.commitModalOverlay}>
            <View style={styles.commitModalCard}>
              <View style={styles.commitModalHeader}>
                <View style={styles.commitModalHeaderTitleRow}>
                  <Text style={styles.commitModalHeaderIcon}>🗑️</Text>
                  <Text style={[styles.commitModalTitle, { color: colors.ruby }]}>Delete File</Text>
                </View>
                <TouchableOpacity
                  onPress={() => {
                    if (!isDeletingFile) setDeleteFileModalVisible(false);
                  }}
                  disabled={isDeletingFile}
                  style={styles.safetyCloseBtn}
                >
                  <Text style={styles.safetyCloseText}>✕</Text>
                </TouchableOpacity>
              </View>

              <View style={styles.commitTargetCard}>
                <Text style={styles.commitTargetPath} numberOfLines={1}>
                  📄 {viewingFile?.path}
                </Text>
                <View style={styles.commitBranchRow}>
                  <Text style={styles.commitBranchLabel}>Target Branch:</Text>
                  <View style={styles.commitBranchBadge}>
                    <Text style={styles.commitBranchBadgeText}>🌿 {selectedBranch}</Text>
                  </View>
                </View>
              </View>

              <Text style={styles.commitInputLabel}>Commit Message *</Text>
              <TextInput
                style={styles.commitMessageInput}
                value={deleteFileMessage}
                onChangeText={setDeleteFileMessage}
                placeholder={`Delete ${viewingFile?.name || 'file'}`}
                placeholderTextColor={colors.textMuted}
                autoCapitalize="sentences"
                editable={!isDeletingFile}
              />

              <View style={[styles.commitWarningBox, { borderColor: colors.rubyMuted, backgroundColor: colors.rubyMuted + '18' }]}>
                <Text style={[styles.commitWarningText, { color: colors.ruby }]}>
                  ⚠️ This action will commit and push the permanent deletion of this file directly to branch <Text style={{ fontWeight: 'bold' }}>{selectedBranch}</Text>.
                </Text>
              </View>

              <View style={styles.commitModalActions}>
                <TouchableOpacity
                  style={styles.commitCancelBtn}
                  onPress={() => setDeleteFileModalVisible(false)}
                  disabled={isDeletingFile}
                  activeOpacity={0.7}
                >
                  <Text style={styles.commitCancelBtnText}>Cancel</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[
                    styles.commitSubmitBtn,
                    { backgroundColor: colors.ruby },
                    (!deleteFileMessage.trim() || isDeletingFile) && styles.commitSubmitBtnDisabled,
                  ]}
                  onPress={handleExecuteDeleteFile}
                  disabled={!deleteFileMessage.trim() || isDeletingFile}
                  activeOpacity={0.8}
                >
                  {isDeletingFile ? (
                    <ActivityIndicator size="small" color="#FFFFFF" />
                  ) : (
                    <Text style={styles.commitSubmitBtnText}>Push Deletion 🚀</Text>
                  )}
                </TouchableOpacity>
              </View>
            </View>
          </View>
        </Modal>

        {/* Issue / PR Discussion & Comments Modal */}
        <Modal
          visible={selectedIssueForComments !== null}
          animationType="slide"
          transparent
          onRequestClose={() => setSelectedIssueForComments(null)}
        >
          <View style={styles.commentsModalContainer}>
            <View style={styles.commentsModalContent}>
              <View style={styles.commentsModalHeader}>
                <TouchableOpacity
                  style={styles.commentsBackBtn}
                  onPress={() => {
                    setSelectedIssueForComments(null);
                    setIssueComments([]);
                    setNewCommentText('');
                  }}
                  activeOpacity={0.7}
                >
                  <Text style={styles.commentsBackText}>← Back</Text>
                </TouchableOpacity>

                <View style={styles.commentsHeaderTitleBox}>
                  <Text style={styles.commentsModalTitle} numberOfLines={1}>
                    #{selectedIssueForComments?.number} {selectedIssueForComments?.title}
                  </Text>
                  <Text style={styles.commentsModalSubtitle}>
                    {selectedIssueForComments?.type === 'pr' ? 'Pull Request' : 'Issue'} ·{' '}
                    <Text
                      style={{
                        color:
                          selectedIssueForComments?.state === 'open'
                            ? colors.emerald
                            : colors.ruby,
                        fontWeight: '700',
                      }}
                    >
                      {(selectedIssueForComments?.state || '').toUpperCase()}
                    </Text>
                  </Text>
                </View>

                <TouchableOpacity
                  style={[
                    styles.stateToggleBtn,
                    selectedIssueForComments?.state === 'open'
                      ? styles.closeIssueBtn
                      : styles.reopenIssueBtn,
                  ]}
                  onPress={handleToggleIssueState}
                  disabled={closingIssue}
                  activeOpacity={0.7}
                >
                  <Text style={styles.stateToggleBtnText}>
                    {closingIssue
                      ? '...'
                      : selectedIssueForComments?.state === 'open'
                      ? '✕ Close'
                      : '↺ Reopen'}
                  </Text>
                </TouchableOpacity>
              </View>

              <ScrollView
                style={styles.commentsScrollView}
                contentContainerStyle={{ padding: Spacing.md, paddingBottom: 24 }}
              >
                {commentsLoading ? (
                  <View style={{ paddingVertical: 40, alignItems: 'center' }}>
                    <ActivityIndicator size="small" color={colors.primary} />
                    <Text style={[styles.emptySubText, { marginTop: 8 }]}>
                      Loading discussion...
                    </Text>
                  </View>
                ) : issueComments.length === 0 ? (
                  <View style={{ paddingVertical: 40, alignItems: 'center' }}>
                    <Text style={styles.emptySubText}>
                      No comments yet on this discussion.
                    </Text>
                  </View>
                ) : (
                  issueComments.map((c) => (
                    <View key={c.id} style={styles.commentItemCard}>
                      <View style={styles.commentMetaRow}>
                        <Text style={styles.commentAuthor}>@{c.user.login}</Text>
                        <Text style={styles.commentTimestamp}>
                          {formatRepoTimestamp(c.created_at)}
                        </Text>
                      </View>
                      <Text style={styles.commentBodyText} selectable>
                        {c.body}
                      </Text>
                    </View>
                  ))
                )}
              </ScrollView>

              {/* Reply Input Bar */}
              <View style={styles.commentInputRow}>
                <TextInput
                  style={styles.commentTextInput}
                  value={newCommentText}
                  onChangeText={setNewCommentText}
                  placeholder="Write a comment..."
                  placeholderTextColor={colors.textMuted}
                  multiline
                  numberOfLines={2}
                  editable={!postingComment}
                />
                <TouchableOpacity
                  style={[
                    styles.commentSendBtn,
                    (!newCommentText.trim() || postingComment) &&
                      styles.commentSendBtnDisabled,
                  ]}
                  onPress={handlePostComment}
                  disabled={!newCommentText.trim() || postingComment}
                  activeOpacity={0.7}
                >
                  {postingComment ? (
                    <ActivityIndicator size="small" color="#FFFFFF" />
                  ) : (
                    <Text style={styles.commentSendBtnText}>Post</Text>
                  )}
                </TouchableOpacity>
              </View>
            </View>
          </View>
        </Modal>

        {/* App-Themed Pop-Up Dialog */}
        <ThemedDialog
          visible={dialogConfig.visible}
          title={dialogConfig.title}
          message={dialogConfig.message}
          icon={dialogConfig.icon}
          type={dialogConfig.type}
          buttons={dialogConfig.buttons}
          onClose={hideDialog}
        />
      </View>
    </Modal>
  );
};

const createStyles = (colors: ThemePalette) => StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: Spacing.lg,
    paddingTop: 50,
    paddingBottom: Spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: colors.cardBorder,
  },
  closeButton: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: colors.cardElevated,
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeButtonText: {
    color: colors.textSecondary,
    fontSize: 16,
    fontWeight: '700',
  },
  headerTitleBox: {
    flex: 1,
    alignItems: 'center',
    paddingHorizontal: Spacing.md,
  },
  repoName: {
    fontSize: 17,
    fontWeight: '800',
    color: colors.textPrimary,
  },
  repoOwner: {
    fontSize: 12,
    color: colors.textMuted,
    marginTop: 2,
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  iconButton: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: colors.cardElevated,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconButtonStarred: {
    backgroundColor: 'rgba(234, 179, 8, 0.15)',
    borderWidth: 1,
    borderColor: 'rgba(234, 179, 8, 0.4)',
  },
  actionIcon: {
    fontSize: 16,
  },
  statsBar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: Spacing.lg,
    paddingVertical: Spacing.md,
    gap: 8,
    borderBottomWidth: 1,
    borderBottomColor: colors.cardBorder,
  },
  statPill: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.card,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.cardBorder,
  },
  branchPill: {
    maxWidth: 130,
    backgroundColor: colors.cardElevated,
  },
  branchPillText: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.cyan,
    marginRight: 4,
  },
  dropdownCaret: {
    fontSize: 10,
    color: colors.cyan,
  },
  statIcon: {
    fontSize: 12,
    marginRight: 4,
  },
  statValue: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  languageDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    marginRight: 6,
  },
  repoMetaTimeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingHorizontal: Spacing.lg,
    paddingVertical: 6,
    backgroundColor: colors.backgroundElevated,
    borderBottomWidth: 1,
    borderBottomColor: colors.cardBorder,
    flexWrap: 'wrap',
  },
  repoMetaTimeText: {
    fontSize: 11,
    color: colors.textMuted,
  },
  tabsScrollView: {
    flexGrow: 0,
    borderBottomWidth: 1,
    borderBottomColor: colors.cardBorder,
    backgroundColor: colors.backgroundElevated,
  },
  tabsRow: {
    flexDirection: 'row',
    paddingHorizontal: Spacing.md,
  },
  tab: {
    flexShrink: 0,
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderBottomWidth: 2,
    borderBottomColor: 'transparent',
  },
  tabActive: {
    borderBottomColor: colors.primary,
  },
  tabText: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.textMuted,
  },
  tabTextActive: {
    color: colors.textPrimary,
    fontWeight: '700',
  },
  loadingContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  contentScroll: {
    flex: 1,
  },
  contentPadding: {
    padding: Spacing.lg,
    paddingBottom: 40,
  },
  readmeCard: {
    backgroundColor: colors.card,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.cardBorder,
    padding: Spacing.lg,
  },
  readmeHeader: {
    borderBottomWidth: 1,
    borderBottomColor: colors.cardBorder,
    paddingBottom: Spacing.sm,
    marginBottom: Spacing.md,
  },
  readmeHeaderTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  readmeBody: {
    fontSize: 13,
    color: colors.textSecondary,
    lineHeight: 22,
    fontFamily: 'monospace',
  },
  codeContainer: {
    flex: 1,
  },
  treeContainer: {
    backgroundColor: colors.card,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.cardBorder,
    overflow: 'hidden',
  },
  treeUpRow: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: Spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: colors.cardBorder,
    backgroundColor: colors.backgroundElevated,
  },
  treeUpText: {
    color: colors.cyan,
    fontSize: 13,
    fontWeight: '600',
    marginLeft: 8,
  },
  treeItemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: Spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: colors.cardBorder,
  },
  treeIcon: {
    fontSize: 16,
    marginRight: 10,
  },
  treeItemName: {
    flex: 1,
    fontSize: 14,
    color: colors.textPrimary,
    fontWeight: '500',
  },
  treeItemSize: {
    fontSize: 11,
    color: colors.textMuted,
  },
  fileViewer: {
    backgroundColor: colors.codeBackground,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.codeBorder,
    overflow: 'hidden',
  },
  fileViewerHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: colors.cardElevated,
    paddingHorizontal: Spacing.md,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: colors.cardBorder,
  },
  backButton: {
    paddingVertical: 4,
    paddingHorizontal: 8,
  },
  backButtonText: {
    color: colors.primary,
    fontSize: 13,
    fontWeight: '700',
  },
  fileSizeText: {
    fontSize: 12,
    color: colors.textMuted,
  },
  fileViewerHeaderRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  editFileBtn: {
    backgroundColor: colors.primaryMuted,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: colors.primary,
  },
  editFileBtnText: {
    color: colors.primary,
    fontSize: 12,
    fontWeight: '700',
  },
  pushActionBtn: {
    backgroundColor: colors.emerald,
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 8,
  },
  pushActionBtnText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
  },
  fileActionsBar: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
    paddingHorizontal: Spacing.md,
    paddingVertical: 8,
    backgroundColor: colors.card,
    borderBottomWidth: 1,
    borderBottomColor: colors.cardBorder,
  },
  fileActionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.cardElevated,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: colors.cardBorder,
  },
  fileActionBtnActive: {
    backgroundColor: colors.primaryMuted,
    borderColor: colors.primary,
  },
  fileActionBtnText: {
    color: colors.textPrimary,
    fontSize: 12,
    fontWeight: '600',
  },
  fileActionBtnDanger: {
    borderColor: colors.rubyMuted,
    backgroundColor: colors.rubyMuted + '18',
  },
  fileActionBtnDangerText: {
    color: colors.ruby,
  },
  fileHistoryContainer: {
    padding: Spacing.md,
  },
  fileHistoryLoading: {
    padding: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  fileHistoryLoadingText: {
    color: colors.textMuted,
    fontSize: 13,
    marginTop: 8,
  },
  fileHistoryBanner: {
    paddingVertical: 8,
    paddingHorizontal: 4,
    marginBottom: 8,
  },
  fileHistoryBannerText: {
    color: colors.textSecondary,
    fontSize: 12,
    fontWeight: '500',
  },
  fileCommitsList: {
    gap: 8,
  },
  editorWrapper: {
    backgroundColor: colors.codeBackground,
    height: 520,
  },
  editorMetaBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: Spacing.md,
    paddingVertical: 8,
    backgroundColor: colors.cardElevated,
    borderBottomWidth: 1,
    borderBottomColor: colors.cardBorder,
  },
  editorBranchPill: {
    backgroundColor: colors.card,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: colors.cardBorder,
  },
  editorBranchText: {
    fontSize: 11,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  editorStatusText: {
    fontSize: 11,
    color: colors.textMuted,
    fontWeight: '600',
  },
  editorStatusModified: {
    color: colors.gold,
  },
  editorInput: {
    fontFamily: 'monospace',
    fontSize: 12,
    lineHeight: 18,
    color: colors.textPrimary,
    padding: Spacing.md,
    minHeight: 360,
  },
  commitModalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.7)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: Spacing.lg,
  },
  commitModalCard: {
    backgroundColor: colors.card,
    borderRadius: 16,
    width: '100%',
    maxWidth: 440,
    padding: Spacing.lg,
    borderWidth: 1,
    borderColor: colors.cardBorder,
  },
  commitModalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: Spacing.md,
  },
  commitModalHeaderTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  commitModalHeaderIcon: {
    fontSize: 18,
  },
  commitModalTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  commitTargetCard: {
    backgroundColor: colors.cardElevated,
    borderRadius: 10,
    padding: Spacing.sm,
    marginBottom: Spacing.md,
    borderWidth: 1,
    borderColor: colors.cardBorder,
  },
  commitTargetPath: {
    fontSize: 12,
    fontFamily: 'monospace',
    color: colors.textPrimary,
    marginBottom: 6,
  },
  commitBranchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  commitBranchLabel: {
    fontSize: 11,
    color: colors.textMuted,
  },
  commitBranchBadge: {
    backgroundColor: colors.primaryMuted,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  commitBranchBadgeText: {
    fontSize: 11,
    fontWeight: '600',
    color: colors.primary,
  },
  commitInputLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.textMuted,
    marginBottom: 6,
  },
  commitMessageInput: {
    backgroundColor: colors.background,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.cardBorder,
    paddingHorizontal: Spacing.md,
    paddingVertical: 10,
    fontSize: 13,
    color: colors.textPrimary,
    marginBottom: Spacing.md,
  },
  commitDescInput: {
    backgroundColor: colors.background,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.cardBorder,
    paddingHorizontal: Spacing.md,
    paddingVertical: 10,
    fontSize: 13,
    color: colors.textPrimary,
    minHeight: 70,
    marginBottom: Spacing.md,
  },
  commitWarningBox: {
    backgroundColor: colors.cyanMuted,
    borderRadius: 8,
    padding: 10,
    marginBottom: Spacing.lg,
    borderWidth: 1,
    borderColor: colors.cyan,
  },
  commitWarningText: {
    fontSize: 11,
    color: colors.cyan,
    lineHeight: 16,
  },
  commitModalActions: {
    flexDirection: 'row',
    gap: 10,
  },
  commitCancelBtn: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.cardBorder,
    alignItems: 'center',
    justifyContent: 'center',
  },
  commitCancelBtnText: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.textMuted,
  },
  commitSubmitBtn: {
    flex: 1.5,
    backgroundColor: colors.emerald,
    paddingVertical: 12,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  commitSubmitBtnDisabled: {
    opacity: 0.5,
  },
  commitSubmitBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  codeHorizontalScroll: {
    paddingVertical: Spacing.sm,
  },
  codeEditorBox: {
    paddingHorizontal: Spacing.md,
  },
  codeLineRow: {
    flexDirection: 'row',
    paddingVertical: 2,
  },
  codeLineNumber: {
    width: 36,
    color: colors.codeLineNumber,
    fontSize: 12,
    fontFamily: 'monospace',
    textAlign: 'right',
    marginRight: 12,
  },
  codeLineText: {
    color: colors.textPrimary,
    fontSize: 12,
    fontFamily: 'monospace',
  },
  codeSearchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.cardElevated,
    borderRadius: 10,
    paddingHorizontal: Spacing.sm,
    paddingVertical: 6,
    marginHorizontal: Spacing.sm,
    marginVertical: Spacing.sm,
    borderWidth: 1,
    borderColor: colors.cardBorder,
  },
  codeSearchIcon: {
    fontSize: 13,
    marginRight: 6,
  },
  codeSearchInput: {
    flex: 1,
    color: colors.textPrimary,
    fontSize: 13,
    padding: 0,
  },
  codeClearBtn: {
    fontSize: 13,
    color: colors.textMuted,
    paddingHorizontal: 6,
  },
  codeLineRowMatched: {
    backgroundColor: colors.primaryMuted,
    borderRadius: 4,
  },
  codeLineTextMatched: {
    color: colors.primary,
    fontWeight: '700',
  },
  codeTruncatedBanner: {
    paddingVertical: Spacing.md,
    paddingHorizontal: Spacing.md,
    alignItems: 'center',
    borderTopWidth: 1,
    borderTopColor: colors.codeBorder,
    marginTop: Spacing.sm,
  },
  codeTruncatedText: {
    fontSize: 12,
    color: colors.textMuted,
    marginBottom: 6,
  },
  codeTruncatedLink: {
    fontSize: 12,
    color: colors.primary,
    fontWeight: '600',
  },
  binaryCard: {
    padding: Spacing.xl,
    alignItems: 'center',
    justifyContent: 'center',
  },
  binaryIcon: {
    fontSize: 36,
    marginBottom: Spacing.sm,
  },
  binaryTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.textPrimary,
    marginBottom: 4,
  },
  binarySubtitle: {
    fontSize: 12,
    color: colors.textMuted,
    textAlign: 'center',
    marginBottom: Spacing.md,
    paddingHorizontal: Spacing.md,
  },
  binaryOpenBtn: {
    backgroundColor: colors.primary,
    paddingHorizontal: Spacing.lg,
    paddingVertical: 10,
    borderRadius: 10,
  },
  binaryOpenBtnText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
  commitsContainer: {
    gap: 12,
  },
  commitItem: {
    backgroundColor: colors.card,
    borderRadius: 12,
    padding: Spacing.md,
    borderWidth: 1,
    borderColor: colors.cardBorder,
  },
  commitHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 6,
  },
  commitShaBadge: {
    fontSize: 11,
    fontFamily: 'monospace',
    color: colors.cyan,
    backgroundColor: colors.cyanMuted,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
  },
  commitDate: {
    fontSize: 11,
    color: colors.textMuted,
  },
  commitMessage: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.textPrimary,
    marginBottom: 4,
  },
  commitAuthorLine: {
    fontSize: 12,
    color: colors.textSecondary,
  },
  commitDetailCard: {
    backgroundColor: colors.card,
    borderRadius: 14,
    padding: Spacing.lg,
    borderWidth: 1,
    borderColor: colors.cardBorder,
  },
  commitDetailMsg: {
    fontSize: 16,
    fontWeight: '700',
    color: colors.textPrimary,
    marginTop: Spacing.md,
    marginBottom: Spacing.md,
  },
  commitShaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: Spacing.md,
    gap: 8,
  },
  shaBadge: {
    fontSize: 12,
    fontFamily: 'monospace',
    color: colors.primary,
    backgroundColor: colors.primaryMuted,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
  },
  commitAuthor: {
    fontSize: 12,
    color: colors.textSecondary,
  },
  diffStatsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingTop: Spacing.sm,
    borderTopWidth: 1,
    borderTopColor: colors.cardBorder,
  },
  diffAdd: {
    color: colors.emerald,
    fontSize: 13,
    fontWeight: '700',
  },
  diffDel: {
    color: colors.ruby,
    fontSize: 13,
    fontWeight: '700',
  },
  diffTotal: {
    color: colors.textMuted,
    fontSize: 12,
  },
  issuesContainer: {
    gap: 12,
  },
  issueFilterRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: Spacing.sm,
  },
  filterChip: {
    flexShrink: 0,
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 12,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.cardBorder,
  },
  filterChipActive: {
    backgroundColor: colors.primary,
    borderColor: colors.primary,
  },
  filterChipText: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  filterChipTextActive: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  sectionHeader: {
    fontSize: 15,
    fontWeight: '800',
    color: colors.textPrimary,
    marginBottom: Spacing.sm,
  },
  issueCard: {
    backgroundColor: colors.card,
    borderRadius: 12,
    padding: Spacing.md,
    borderWidth: 1,
    borderColor: colors.cardBorder,
  },
  issueHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
  },
  stateBadgePR: {
    backgroundColor: colors.emeraldMuted,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  stateBadgeIssue: {
    backgroundColor: colors.emeraldMuted,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  stateBadgeClosed: {
    backgroundColor: colors.rubyMuted,
  },
  stateBadgeText: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  issueDate: {
    fontSize: 11,
    color: colors.textMuted,
  },
  issueTitle: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.textPrimary,
    marginBottom: 4,
  },
  issueBody: {
    fontSize: 12,
    color: colors.textSecondary,
    lineHeight: 18,
  },
  diffPills: {
    flexDirection: 'row',
    gap: 6,
    marginTop: 6,
  },
  actionsContainer: {
    gap: 12,
  },
  workflowCard: {
    backgroundColor: colors.card,
    borderRadius: 12,
    padding: Spacing.md,
    borderWidth: 1,
    borderColor: colors.cardBorder,
  },
  workflowHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  conclusionBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  conclusionIcon: {
    fontSize: 14,
  },
  workflowName: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  runNumber: {
    fontSize: 12,
    fontFamily: 'monospace',
    color: colors.cyan,
  },
  workflowMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  workflowBranch: {
    fontSize: 12,
    color: colors.textSecondary,
  },
  workflowSha: {
    fontSize: 12,
    fontFamily: 'monospace',
    color: colors.primary,
  },
  workflowDate: {
    fontSize: 12,
    color: colors.textMuted,
    marginLeft: 'auto',
  },
  releasesContainer: {
    gap: 14,
  },
  releaseCard: {
    backgroundColor: colors.card,
    borderRadius: 14,
    padding: Spacing.lg,
    borderWidth: 1,
    borderColor: colors.cardBorder,
  },
  releaseHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 8,
  },
  tagBadge: {
    backgroundColor: colors.cyanMuted,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  tagBadgeText: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.cyan,
  },
  prereleaseBadge: {
    backgroundColor: colors.rubyMuted,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  prereleaseText: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.ruby,
  },
  releaseDate: {
    fontSize: 11,
    color: colors.textMuted,
    marginLeft: 'auto',
  },
  releaseTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: colors.textPrimary,
    marginBottom: 6,
  },
  releaseBody: {
    fontSize: 12,
    color: colors.textSecondary,
    lineHeight: 18,
    marginBottom: 4,
  },
  expandableTextContainer: {
    marginVertical: 2,
  },
  expandToggleText: {
    fontSize: 11,
    fontWeight: '700',
    marginTop: 2,
    marginBottom: Spacing.sm,
  },
  assetsSection: {
    marginTop: Spacing.md,
    paddingTop: Spacing.sm,
    borderTopWidth: 1,
    borderTopColor: colors.cardBorder,
    gap: 8,
  },
  assetsTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.textPrimary,
    marginBottom: 4,
  },
  assetRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.cardElevated,
    paddingHorizontal: Spacing.md,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: colors.cardBorder,
  },
  assetIcon: {
    fontSize: 13,
    marginRight: 8,
  },
  assetName: {
    flex: 1,
    fontSize: 12,
    color: colors.cyan,
    fontWeight: '600',
  },
  assetSize: {
    fontSize: 11,
    color: colors.textMuted,
  },
  assetInstallBadge: {
    marginLeft: 8,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    backgroundColor: `${colors.primary}22`,
    borderWidth: 1,
    borderColor: `${colors.primary}55`,
  },
  assetInstallBadgeText: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.primary,
  },
  insightsContainer: {
    gap: 16,
  },
  insightSectionCard: {
    backgroundColor: colors.card,
    borderRadius: 14,
    padding: Spacing.lg,
    borderWidth: 1,
    borderColor: colors.cardBorder,
  },
  langBarContainer: {
    flexDirection: 'row',
    height: 10,
    borderRadius: 5,
    overflow: 'hidden',
    backgroundColor: colors.cardElevated,
    marginVertical: Spacing.md,
  },
  langBarSegment: {
    height: '100%',
  },
  langLegendGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
    marginTop: Spacing.sm,
  },
  langLegendItem: {
    flexDirection: 'row',
    alignItems: 'center',
    marginRight: 8,
  },
  langLegendDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    marginRight: 6,
  },
  langLegendName: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.textPrimary,
    marginRight: 4,
  },
  langLegendPercent: {
    fontSize: 11,
    color: colors.textMuted,
  },
  contributorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: colors.cardBorder,
  },
  rankBadge: {
    width: 28,
    alignItems: 'center',
  },
  rankText: {
    fontSize: 12,
    fontWeight: '800',
    color: colors.textMuted,
  },
  contributorName: {
    flex: 1,
    fontSize: 13,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  contributorCountBadge: {
    backgroundColor: colors.primaryMuted,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
  },
  contributorCountText: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.primary,
  },
  modalLoadMoreBtn: {
    backgroundColor: colors.cardElevated,
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: colors.cardBorder,
    marginTop: Spacing.sm,
  },
  modalLoadMoreText: {
    color: colors.cyan,
    fontSize: 13,
    fontWeight: '700',
  },
  emptyCard: {
    backgroundColor: colors.card,
    borderRadius: 14,
    padding: Spacing.xl,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: colors.cardBorder,
  },
  emptyDetailText: {
    fontSize: 13,
    color: colors.textMuted,
    textAlign: 'center',
  },
  emptySubText: {
    fontSize: 12,
    color: colors.textMuted,
    fontStyle: 'italic',
    paddingVertical: 8,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.7)',
    justifyContent: 'center',
    padding: Spacing.xl,
  },
  branchModalCard: {
    backgroundColor: colors.card,
    borderRadius: 16,
    maxHeight: '70%',
    borderWidth: 1,
    borderColor: colors.cardBorder,
    overflow: 'hidden',
  },
  branchModalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: Spacing.lg,
    borderBottomWidth: 1,
    borderBottomColor: colors.cardBorder,
  },
  branchModalTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: colors.textPrimary,
  },
  branchModalClose: {
    padding: 4,
  },
  branchModalCloseText: {
    color: colors.textMuted,
    fontSize: 16,
    fontWeight: '700',
  },
  branchList: {
    padding: Spacing.md,
  },
  branchModeTabs: {
    flexDirection: 'row',
    borderBottomWidth: 1,
    borderBottomColor: colors.cardBorder,
    backgroundColor: colors.cardElevated,
  },
  branchModeTab: {
    flex: 1,
    paddingVertical: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  branchModeTabActive: {
    borderBottomWidth: 2,
    borderBottomColor: colors.primary,
    backgroundColor: colors.card,
  },
  branchModeTabText: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.textMuted,
  },
  branchModeTabTextActive: {
    color: colors.primary,
    fontWeight: '800',
  },
  branchItemMain: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
  },
  branchDeleteBtn: {
    padding: 6,
    marginLeft: 6,
  },
  branchDeleteBtnText: {
    fontSize: 13,
  },
  branchActionForm: {
    padding: Spacing.lg,
  },
  branchFormLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.textMuted,
    letterSpacing: 0.5,
    marginBottom: 6,
  },
  branchInput: {
    backgroundColor: colors.cardElevated,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: colors.cardBorder,
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: colors.textPrimary,
    fontSize: 13,
  },
  branchFormSubtext: {
    fontSize: 11,
    color: colors.textMuted,
    marginTop: 6,
    marginBottom: 16,
  },
  branchSubmitBtn: {
    backgroundColor: colors.primary,
    borderRadius: 8,
    paddingVertical: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  branchSubmitBtnText: {
    color: '#fff',
    fontWeight: '800',
    fontSize: 13,
  },
  codeToolbar: {
    flexDirection: 'row',
    gap: 8,
    paddingHorizontal: Spacing.lg,
    paddingVertical: Spacing.sm,
    borderBottomWidth: 1,
    borderBottomColor: colors.cardBorder,
  },
  codeToolbarBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.cardElevated,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: colors.cardBorder,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  codeToolbarBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  codeToolbarBtnPrimary: {
    backgroundColor: colors.primaryMuted,
    borderColor: colors.primary,
  },
  codeToolbarBtnPrimaryText: {
    fontSize: 12,
    fontWeight: '800',
    color: colors.primary,
  },
  btnDisabled: {
    opacity: 0.5,
  },
  branchItem: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: Spacing.md,
    borderRadius: 10,
    marginBottom: 4,
  },
  branchItemActive: {
    backgroundColor: colors.cardElevated,
  },
  branchItemIcon: {
    fontSize: 14,
    marginRight: 10,
  },
  branchItemText: {
    flex: 1,
    fontSize: 14,
    color: colors.textSecondary,
    fontWeight: '500',
  },
  branchItemTextActive: {
    color: colors.primary,
    fontWeight: '700',
  },
  protectedBadge: {
    backgroundColor: colors.cardElevated,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: colors.cardBorder,
    marginRight: 8,
  },
  protectedText: {
    fontSize: 10,
    color: colors.textMuted,
  },
  checkIcon: {
    color: colors.primary,
    fontWeight: '800',
    fontSize: 14,
  },
  dangerZoneCard: {
    backgroundColor: colors.card,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: 'rgba(239, 68, 68, 0.4)',
    marginTop: Spacing.lg,
    overflow: 'hidden',
  },
  dangerZoneHeader: {
    backgroundColor: 'rgba(239, 68, 68, 0.08)',
    paddingHorizontal: Spacing.lg,
    paddingVertical: Spacing.sm,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(239, 68, 68, 0.2)',
  },
  dangerZoneTitle: {
    fontSize: 12,
    fontWeight: '800',
    color: colors.ruby,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  dangerZoneContent: {
    padding: Spacing.lg,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  dangerZoneTextWrap: {
    flex: 1,
  },
  dangerActionTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.textPrimary,
    marginBottom: 2,
  },
  dangerActionDesc: {
    fontSize: 12,
    color: colors.textSecondary,
    lineHeight: 16,
  },
  deleteRepoBtn: {
    backgroundColor: colors.ruby,
    paddingHorizontal: 16,
    paddingVertical: 9,
    borderRadius: 10,
  },
  deleteRepoBtnText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
  safetyModalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.85)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: Spacing.lg,
  },
  safetyModalCard: {
    backgroundColor: colors.card,
    borderRadius: 16,
    borderWidth: 1.5,
    borderColor: 'rgba(239, 68, 68, 0.5)',
    width: '100%',
    maxWidth: 420,
    padding: Spacing.xl,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.6,
    shadowRadius: 20,
    elevation: 20,
  },
  safetyModalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: Spacing.md,
  },
  safetyModalTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: colors.ruby,
    letterSpacing: 0.3,
  },
  safetyCloseBtn: {
    padding: 6,
  },
  safetyCloseText: {
    fontSize: 14,
    color: colors.textSecondary,
    fontWeight: '700',
  },
  safetyWarningBox: {
    backgroundColor: 'rgba(239, 68, 68, 0.08)',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'rgba(239, 68, 68, 0.25)',
    padding: Spacing.md,
    marginBottom: Spacing.lg,
  },
  safetyWarningTitle: {
    fontSize: 12,
    fontWeight: '800',
    color: colors.ruby,
    marginBottom: 4,
  },
  safetyWarningDesc: {
    fontSize: 12,
    color: colors.textSecondary,
    lineHeight: 18,
  },
  safetyPromptLabel: {
    fontSize: 13,
    color: colors.textPrimary,
    marginBottom: 8,
  },
  safetyPromptTarget: {
    fontWeight: '700',
    fontFamily: 'monospace',
    color: colors.cyan,
  },
  safetyInput: {
    backgroundColor: colors.cardElevated,
    borderRadius: 10,
    borderWidth: 1.5,
    borderColor: colors.cardBorder,
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: colors.textPrimary,
    fontSize: 13,
    fontFamily: 'monospace',
    marginBottom: Spacing.lg,
  },
  safetyInputMatched: {
    borderColor: colors.ruby,
  },
  safetyDeleteBtn: {
    backgroundColor: colors.ruby,
    borderRadius: 10,
    paddingVertical: 12,
    paddingHorizontal: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  safetyDeleteBtnDisabled: {
    opacity: 0.35,
  },
  safetyDeleteBtnText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '800',
    textAlign: 'center',
  },
  discussionButton: {
    marginTop: 8,
    paddingVertical: 6,
    paddingHorizontal: 10,
    backgroundColor: colors.cardElevated,
    borderRadius: 8,
    alignSelf: 'flex-start',
    borderWidth: 1,
    borderColor: colors.cardBorder,
  },
  discussionButtonText: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.primary,
  },
  commentsModalContainer: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.7)',
    justifyContent: 'flex-end',
  },
  commentsModalContent: {
    backgroundColor: colors.background,
    borderTopLeftRadius: 18,
    borderTopRightRadius: 18,
    maxHeight: '85%',
    minHeight: '60%',
  },
  commentsModalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: colors.cardBorder,
    gap: 8,
  },
  commentsBackBtn: {
    paddingVertical: 6,
    paddingHorizontal: 8,
  },
  commentsBackText: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.primary,
  },
  commentsHeaderTitleBox: {
    flex: 1,
  },
  commentsModalTitle: {
    fontSize: 14,
    fontWeight: '800',
    color: colors.textPrimary,
  },
  commentsModalSubtitle: {
    fontSize: 11,
    color: colors.textMuted,
    marginTop: 2,
  },
  stateToggleBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
  },
  closeIssueBtn: {
    backgroundColor: 'rgba(239, 68, 68, 0.1)',
    borderColor: 'rgba(239, 68, 68, 0.3)',
  },
  reopenIssueBtn: {
    backgroundColor: 'rgba(16, 185, 129, 0.1)',
    borderColor: 'rgba(16, 185, 129, 0.3)',
  },
  stateToggleBtnText: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  commentsScrollView: {
    flex: 1,
  },
  commentItemCard: {
    backgroundColor: colors.card,
    borderRadius: 12,
    padding: Spacing.md,
    marginBottom: Spacing.sm,
    borderWidth: 1,
    borderColor: colors.cardBorder,
  },
  commentMetaRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
  },
  commentAuthor: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.primary,
  },
  commentTimestamp: {
    fontSize: 11,
    color: colors.textMuted,
  },
  commentBodyText: {
    fontSize: 13,
    color: colors.textPrimary,
    lineHeight: 18,
  },
  commentInputRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    padding: Spacing.md,
    borderTopWidth: 1,
    borderTopColor: colors.cardBorder,
    gap: 8,
    backgroundColor: colors.card,
  },
  commentTextInput: {
    flex: 1,
    backgroundColor: colors.cardElevated,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.cardBorder,
    paddingHorizontal: 12,
    paddingVertical: 8,
    color: colors.textPrimary,
    fontSize: 13,
    maxHeight: 90,
  },
  commentSendBtn: {
    backgroundColor: colors.primary,
    borderRadius: 10,
    paddingHorizontal: 16,
    paddingVertical: 10,
    justifyContent: 'center',
    alignItems: 'center',
  },
  commentSendBtnDisabled: {
    opacity: 0.35,
  },
  commentSendBtnText: {
    fontSize: 13,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  diffPreviewContainer: {
    marginVertical: Spacing.sm,
    backgroundColor: colors.cardElevated,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.cardBorder,
    overflow: 'hidden',
  },
  diffSummaryHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  diffReviewToggleText: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.cyan,
  },
  diffLinesScrollView: {
    maxHeight: 130,
    borderTopWidth: 1,
    borderTopColor: colors.cardBorder,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  diffEmptyText: {
    fontSize: 12,
    fontStyle: 'italic',
    color: colors.textMuted,
    padding: 8,
    textAlign: 'center',
  },
  diffLineRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 2,
    paddingHorizontal: 4,
    borderRadius: 4,
    marginVertical: 1,
  },
  diffLineRowAdd: {
    backgroundColor: 'rgba(16, 185, 129, 0.12)',
  },
  diffLineRowDel: {
    backgroundColor: 'rgba(239, 68, 68, 0.12)',
  },
  diffLinePrefix: {
    width: 14,
    fontSize: 11,
    fontFamily: 'monospace',
    fontWeight: '700',
  },
  diffPrefixAdd: {
    color: colors.emerald,
  },
  diffPrefixDel: {
    color: colors.ruby,
  },
  diffLineContent: {
    flex: 1,
    fontSize: 11,
    fontFamily: 'monospace',
  },
  diffContentAdd: {
    color: colors.emerald,
  },
  diffContentDel: {
    color: colors.ruby,
  },
  diffMoreText: {
    fontSize: 11,
    color: colors.textMuted,
    fontStyle: 'italic',
    padding: 4,
    textAlign: 'center',
  },
});
