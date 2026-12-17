import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { runRequest } from './cli';
import { parseIssueBody, requestSchema } from './requests';

async function main() {
	const token = process.env.GITHUB_TOKEN;
	const repository = process.env.GITHUB_REPOSITORY;
	const owner = process.env.GITHUB_REPOSITORY_OWNER;
	if (!token || !repository || !/^[\w.-]+\/[\w.-]+$/.test(repository))
		throw new Error('缺少有效 GitHub 工作流环境。');
	if (process.env.GITHUB_ACTOR !== owner)
		throw new Error('只有仓库拥有者能执行音乐更新。');
	const event = JSON.parse(
		await readFile(process.env.GITHUB_EVENT_PATH ?? '', 'utf8'),
	);
	const api = async (endpoint: string, method = 'GET', data?: unknown) => {
		const response = await fetch(
			`https://api.github.com/repos/${repository}${endpoint}`,
			{
				method,
				headers: {
					Authorization: `Bearer ${token}`,
					Accept: 'application/vnd.github+json',
					'X-GitHub-Api-Version': '2022-11-28',
					'Content-Type': 'application/json',
				},
				body: data === undefined ? undefined : JSON.stringify(data),
				signal: AbortSignal.timeout(30000),
			},
		);
		if (!response.ok)
			throw new Error(`GitHub ${endpoint} 返回 HTTP ${response.status}`);
		return response.status === 204 ? undefined : response.json();
	};
	const issueNumber =
		event.issue?.number ??
		(event.inputs?.issue_number
			? Number(event.inputs.issue_number)
			: undefined);
	let issue:
		| { user: { login: string }; title: string; body: string | null }
		| undefined;
	if (issueNumber !== undefined) {
		if (!Number.isSafeInteger(issueNumber) || issueNumber <= 0)
			throw new Error('Issue 编号无效。');
		issue = await api(`/issues/${issueNumber}`);
		if (
			!issue ||
			issue.user.login !== owner ||
			!issue.title.startsWith('[Music]')
		)
			throw new Error('只处理仓库拥有者创建的 [Music] Issue。');
	}
	const comment = async (body: string) => {
		if (issue) await api(`/issues/${issueNumber}/comments`, 'POST', { body });
	};
	const escapeMarkdown = (value: string) =>
		value
			.replace(/</g, '&lt;')
			.replace(/>/g, '&gt;')
			.replace(/([`*_\[\]\\])/g, '\\$1');
	try {
		const request = issue
			? parseIssueBody(issue.body ?? '')
			: requestSchema.parse(JSON.parse(event.inputs?.request ?? ''));
		const requestId = issue
			? `${repository}:issue:${issueNumber}`
			: `${repository}:request:${createHash('sha256').update(JSON.stringify(request)).digest('hex')}`;
		const result = await runRequest(process.cwd(), request, { requestId });
		const git = (...args: string[]) =>
			execFileSync('git', args, { encoding: 'utf8' }).trim();
		let committed = false;
		let commit = '';
		if (result.changed && !result.dryRun) {
			git(
				'add',
				'--',
				'src/content/music-artists',
				'src/content/music-tracks',
				'src/content/music-playlists',
				'src/content/music-albums',
			);
			if (git('diff', '--cached', '--name-only')) {
				git('config', 'user.name', 'github-actions[bot]');
				git(
					'config',
					'user.email',
					'41898282+github-actions[bot]@users.noreply.github.com',
				);
				git('commit', '-m', `music: ${request.operation} ${result.entityId}`);
				// Never force-push. A concurrent human update fails safely and can be retried.
				git('push', 'origin', 'HEAD:master');
				commit = git('rev-parse', 'HEAD');
				committed = true;
			}
		}
		let deployment = '';
		// GITHUB_TOKEN pushes do not trigger push workflows; dispatch deployment explicitly.
		if (!result.dryRun) {
			try {
				await api('/actions/workflows/pages.yaml/dispatches', 'POST', {
					ref: 'master',
				});
				deployment = '已请求构建发布，网站更新需等待 Pages 工作流完成。';
			} catch {
				deployment =
					'资料已保存，但未能启动 Pages 发布。请到 Actions 手动运行 pages.yaml；无需重复导入。';
			}
		}
		const warningText = result.warnings.length
			? `\n\n注意：\n${result.warnings
					.slice(0, 30)
					.map((warning) => `- ${escapeMarkdown(warning)}`)
					.join(
						'\n',
					)}${result.warnings.length > 30 ? '\n- 更多缺失资料可在曲目列表查看。' : ''}`
			: '';
		await comment(
			`### ${result.dryRun ? '来源预览完成（未保存）' : '音乐收藏已处理'}\n\n${escapeMarkdown(result.summary).slice(0, 25000)}\n\n条目标识：\`${result.kind}:${result.entityId}\`\n\n${committed ? `已保存提交：${commit}\n\n` : ''}${deployment}${warningText}\n\n[查看工作流](https://github.com/${repository}/actions/runs/${process.env.GITHUB_RUN_ID})`,
		);
		if (issue && !result.warnings.length)
			await api(`/issues/${issueNumber}`, 'PATCH', { state: 'closed' });
	} catch (error) {
		await comment(
			`### 未能完成本次请求\n\n${escapeMarkdown(error instanceof Error ? error.message : String(error)).slice(0, 8000)}\n\n没有发布不完整的更新。请保留此 Issue，修正内容后在 Actions 中填写此 Issue 编号重试。已有收藏不会被空结果覆盖。`,
		);
		throw error;
	}
}

if (import.meta.main)
	main().catch((error) => {
		console.error(error instanceof Error ? error.message : String(error));
		process.exitCode = 1;
	});
