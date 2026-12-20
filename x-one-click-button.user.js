// ==UserScript==
// @name           X One Click Button
// @name:ja        X One Click Button
// @namespace      https://github.com/hakhatz2486/x-one-click-button
// @version        1.4.0
// @description    Adds one-click buttons to block, mute, or unfollow accounts directly from posts and following/follower lists on X (Twitter).
// @description:ja X(Twitter)のポストやフォロー中/フォロワーの一覧に対し、ブロック、ミュート、フォロー解除等の操作をワンクリックで実行できるボタンを追加します。
// @author         hakhatz2486
// @homepageURL    https://greasyfork.org/ja/scripts/587690-x-one-click-button
// @supportURL     https://github.com/hakhatz2486/x-one-click-button/issues
// @downloadURL    https://update.greasyfork.org/scripts/587690/x-one-click-button.user.js
// @updateURL      https://update.greasyfork.org/scripts/587690/x-one-click-button.meta.js
// @license        MIT
// @match          https://x.com/*
// @match          https://twitter.com/*
// @icon           https://www.google.com/s2/favicons?sz=64&domain=x.com
// @grant          none
// @run-at         document-end
// ==/UserScript==

// Xの標準メニューと確認ダイアログをクリックで自動操作し、APIを使わずにアカウント操作を行う。
// Xは旧UI(data-testidあり)と新UI(data-testidなし、data-slot="xds-*"の部品)をアカウント単位で出し分けているため、要素の取得は get* 関数に集約し、旧UIのセレクタを試してから新UIのセレクタを試す。

(function () {
    "use strict";

    function isElementVisible(element) {
        return element.isConnected && element.getClientRects().length > 0;
    }

    function getVisibleElements(selector) {
        return new Set(
            [...document.querySelectorAll(selector)].filter(isElementVisible),
        );
    }

    // 操作前から表示されていた要素を除外し、新しく表示された要素を待機する。
    async function waitForNewElement(selector, excluded, timeout = 2000) {
        return new Promise((resolve) => {
            let timeoutId;
            const findElement = () =>
                [...document.querySelectorAll(selector)].find(
                    (element) =>
                        !excluded.has(element) && isElementVisible(element),
                );
            const observer = new MutationObserver(() => {
                const element = findElement();
                if (element) finish(element);
            });
            const finish = (element) => {
                observer.disconnect();
                clearTimeout(timeoutId);
                resolve(element);
            };

            const element = findElement();
            if (element) {
                finish(element);
                return;
            }

            observer.observe(document.body, {
                attributes: true,
                attributeFilter: ["class", "style", "aria-hidden"],
                childList: true,
                subtree: true,
            });

            timeoutId = setTimeout(() => finish(null), timeout);
        });
    }

    // アクションごとのキーワードと設定
    const ACTION_CONFIG = {
        block: {
            keywords: ["ブロック", "block"],
            excludedKeywords: ["ブロック解除", "ブロックを解除", "unblock"],
            needsConfirm: true,
            hoverColor: "rgb(249, 24, 128)", // ピンク/赤系
            hoverBg: "rgba(249, 24, 128, 0.1)",
        },
        mute: {
            keywords: ["ミュート", "mute"],
            excludedKeywords: ["ミュート解除", "ミュートを解除", "unmute"],
            needsConfirm: false,
            hoverColor: "rgb(29, 155, 240)", // 青系
            hoverBg: "rgba(29, 155, 240, 0.1)",
        },
        unfollow: {
            keywords: ["フォロー解除", "unfollow", "フォローを解除"],
            needsConfirm: true,
            // 誤ってフォロー解除したときにすぐ標準のフォローボタンで戻せるよう、成功後も対象を半透明・操作不可にしない。
            keepTargetInteractive: true,
            hoverColor: "rgb(255, 173, 31)", // オレンジ系
            hoverBg: "rgba(255, 173, 31, 0.1)",
        },
        removeFollower: {
            keywords: ["フォロワーを削除", "remove this follower"],
            needsConfirm: true,
            hoverColor: "rgb(255, 173, 31)", // オレンジ系
            hoverBg: "rgba(255, 173, 31, 0.1)",
        },
        notInterested: {
            keywords: [
                "このポストに興味がない",
                "not interested in this post",
                // 検索結果ページではメニュー項目の文言が異なる。
                "このポストは役に立ちませんでした",
                "this post wasn't helpful",
            ],
            needsConfirm: false,
            hoverColor: "rgb(83, 100, 113)", // グレー系
            hoverBg: "rgba(83, 100, 113, 0.1)",
        },
        delete: {
            keywords: ["削除", "delete"],
            // 「リストから追加/削除」等、削除を含むが対象外の項目を除外する。
            excludedKeywords: ["追加/削除"],
            needsConfirm: true,
            hoverColor: "rgb(244, 33, 46)", // 赤系
            hoverBg: "rgba(244, 33, 46, 0.1)",
        },
    };

    let actionInProgress = false;

    function matchesAction(text, config) {
        const normalizedText = text.toLocaleLowerCase();
        const isExcluded = config.excludedKeywords?.some((keyword) =>
            normalizedText.includes(keyword.toLocaleLowerCase()),
        );
        if (isExcluded) return false;

        return config.keywords.some((keyword) =>
            normalizedText.includes(keyword.toLocaleLowerCase()),
        );
    }

    // UIのクリックを自動化してアクションを実行する共通関数
    async function executeAction(menuBtn, actionType) {
        const config = ACTION_CONFIG[actionType];
        try {
            // 1. 三点リーダー(もっと見る)をクリック
            const existingMenus = getVisibleElements('[role="menu"]');
            menuBtn.click();

            // 2. 今回のクリックで開いたドロップダウンメニューを待機
            const menu = await waitForNewElement(
                '[role="menu"]',
                existingMenus,
            );
            if (!menu) {
                document.body.click();
                return false;
            }

            // メニュー項目の描画を少し待つ
            await new Promise((resolve) => setTimeout(resolve, 100));

            // 対象の項目を探してクリック
            let targetMenuItem = null;
            const items = menu.querySelectorAll('[role="menuitem"]');
            for (const item of items) {
                if (matchesAction(item.textContent, config)) {
                    targetMenuItem = item;
                    break;
                }
            }

            if (!targetMenuItem) {
                document.body.click(); // メニューに項目が存在しない場合は閉じる
                return false;
            }

            // 3. 必要な場合は今回表示された確認ダイアログだけを操作する
            if (config.needsConfirm) {
                return clickAndConfirm(targetMenuItem);
            } else {
                targetMenuItem.click();
                // 確認が不要な場合(ミュートなど)は処理完了を少し待つ
                await new Promise((resolve) => setTimeout(resolve, 300));
            }

            return true;
        } catch (e) {
            console.error(`DOM click ${actionType} failed:`, e);
            document.body.click(); // エラー時にUIをリセット
            return false;
        }
    }

    // 旧UIは確定ボタン自体にtestidがあるが、新UIはダイアログ全体しか識別できないため、ダイアログを待ってから中の確定ボタンを探す。
    const CONFIRM_TARGET_SELECTOR = [
        '[data-testid="confirmationSheetConfirm"]',
        '[role="dialog"][data-slot="xds-modal-surface"]',
    ].join(",");

    function getConfirmButton(target) {
        if (target.matches('[data-testid="confirmationSheetConfirm"]')) {
            return target;
        }
        // 新UIのダイアログはキャンセル、確定の順に並ぶ。
        // 確定ボタンの文言は操作ごとに異なり、表示言語にも依存するため、位置で判定する。
        return (
            [
                ...target.querySelectorAll('button[data-slot="xds-button"]'),
            ].at(-1) || null
        );
    }

    // triggerのクリックで新しく開いた確認ダイアログだけを確定する
    async function clickAndConfirm(trigger) {
        const existingTargets = getVisibleElements(CONFIRM_TARGET_SELECTOR);
        trigger.click();

        const target = await waitForNewElement(
            CONFIRM_TARGET_SELECTOR,
            existingTargets,
        );
        const confirmButton = target && getConfirmButton(target);
        if (!confirmButton) {
            document.body.click(); // ダイアログを閉じる
            return false;
        }

        confirmButton.click();
        return true;
    }

    // Reactの再描画で要素が差し替わることがあるため、クリック直前にメニューボタンを取得し直す。
    async function executeCurrentMenuAction(getMenuButton, actionType) {
        const menuBtn = getMenuButton();
        if (!menuBtn) return false;
        return executeAction(menuBtn, actionType);
    }

    // フォロー中一覧の標準ボタンを使ってフォロー解除する
    async function executeUnfollowButton(cell) {
        try {
            // Reactの再描画後も現在の標準ボタンを使う。
            const unfollowBtn = getNativeUnfollowButton(cell);
            if (!unfollowBtn) return false;

            return await clickAndConfirm(unfollowBtn);
        } catch (e) {
            console.error("DOM click unfollow failed:", e);
            document.body.click();
            return false;
        }
    }

    // フォロー解除したセルで、標準のフォローボタンからフォローし直されたら解決する
    function waitForRefollow(cell) {
        return new Promise((resolve) => {
            // 確定ダイアログを押した直後は標準ボタンがまだ解除ボタンのままのことがあるため、一度消えたのを見届けてから再出現を待つ。
            let unfollowed = false;
            const check = () => {
                const isFollowing = Boolean(getNativeUnfollowButton(cell));
                if (!unfollowed) {
                    unfollowed = !isFollowing;
                    return;
                }
                if (isFollowing) {
                    observer.disconnect();
                    resolve();
                }
            };
            // 旧UIはdata-testidが-unfollowと-followで、新UIはaria-haspopupの有無で切り替わるため、要素の差し替えに加えて両属性の変化も監視する。
            // スクロールでセルが破棄された場合は通知が来ないだけで、監視はセルと一緒に回収される。
            const observer = new MutationObserver(check);
            observer.observe(cell, {
                attributes: true,
                attributeFilter: ["aria-haspopup", "data-testid"],
                childList: true,
                subtree: true,
            });
            check();
        });
    }

    // カスタムボタンを生成するヘルパー関数
    // waitForResetを渡すと、成功後にそのPromiseが解決した時点でボタンを押す前の状態に戻す。
    function createActionButton(
        text,
        actionType,
        onClick,
        { waitForReset } = {},
    ) {
        const config = ACTION_CONFIG[actionType];
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = `custom-btn-${actionType}`;
        btn.textContent = text;

        const baseStyle = `
            background-color: transparent;
            border: 1px solid currentColor;
            border-radius: 9999px;
            color: inherit;
            opacity: 0.6;
            font-size: 13px;
            font-weight: bold;
            cursor: pointer;
            padding: 0 12px;
            height: 30px;
            margin-right: 8px;
            display: inline-flex;
            align-items: center;
            justify-content: center;
            transition: all 0.2s;
            user-select: none;
            white-space: nowrap;
        `;
        btn.style.cssText = baseStyle;

        btn.onmouseover = () => {
            if (btn.disabled) return;
            btn.style.opacity = "1";
            btn.style.backgroundColor = config.hoverBg;
            btn.style.color = config.hoverColor;
            btn.style.borderColor = config.hoverColor;
        };

        btn.onmouseout = () => {
            if (btn.textContent === text) {
                // 配置先で上書きした余白などを維持し、ホバー項目だけ戻す。
                btn.style.opacity = "0.6";
                btn.style.backgroundColor = "transparent";
                btn.style.color = "inherit";
                btn.style.borderColor = "currentColor";
            }
        };

        btn.onclick = async (e) => {
            e.preventDefault();
            e.stopPropagation();

            if (actionInProgress) return;
            actionInProgress = true;

            const parent = btn.parentElement;
            const actionButtons = document.querySelectorAll(
                'button[class^="custom-btn-"]',
            );
            actionButtons.forEach((button) => (button.disabled = true));

            btn.textContent = "Processing...";
            btn.style.opacity = "0.5";

            let success = false;
            let targetEl = null;
            try {
                success = await onClick();

                if (success) {
                    btn.textContent = "Done";
                    btn.style.opacity = "1";
                    btn.style.color = config.hoverColor;
                    btn.style.borderColor = config.hoverColor;
                    btn.style.backgroundColor = config.hoverBg;

                    // 処理対象のコンテナ(ツイートまたはユーザーセル)を半透明に
                    // keepTargetInteractiveでもtargetElは求める。finallyで対象内のカスタムボタンを無効のまま残し、Doneの再クリックで失敗表示になるのを防ぐため。
                    targetEl = parent;
                    while (
                        targetEl &&
                        !targetEl.getAttribute("data-custom-action-added")
                    ) {
                        targetEl = targetEl.parentElement;
                    }
                    if (targetEl && !config.keepTargetInteractive) {
                        targetEl.style.opacity = "0.3";
                        targetEl.style.pointerEvents = "none";
                    }

                    waitForReset?.().then(() => {
                        // 別の操作の実行中は全カスタムボタンを無効にしているため、それに合わせる。
                        btn.disabled = actionInProgress;
                        btn.textContent = text;
                        btn.style.opacity = "0.6";
                        btn.style.backgroundColor = "transparent";
                        btn.style.color = "inherit";
                        btn.style.borderColor = "currentColor";
                    });
                } else {
                    btn.textContent = "Failed";
                    btn.style.opacity = "1";
                    btn.style.color = "red";
                    btn.style.borderColor = "red";
                }
            } catch (error) {
                console.error(`Custom ${actionType} action failed:`, error);
                btn.textContent = "Failed";
                btn.style.opacity = "1";
                btn.style.color = "red";
                btn.style.borderColor = "red";
            } finally {
                actionInProgress = false;
                document
                    .querySelectorAll('button[class^="custom-btn-"]')
                    .forEach((button) => {
                        const isCompletedTarget =
                            success && targetEl?.contains(button);
                        button.disabled = Boolean(isCompletedTarget);
                    });
            }
        };

        return btn;
    }

    // 低評価(興味がない)マークのアイコン
    const NOT_INTERESTED_ICON_SVG = `
        <svg viewBox="0 0 24 24" width="18.75" height="18.75" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M10 15v4a3 3 0 0 0 3 3l4-9V2H5.72a2 2 0 0 0-2 1.7l-1.38 9a2 2 0 0 0 2 2.3zm7-13h2.67A2.31 2.31 0 0 1 22 4v7a2.31 2.31 0 0 1-2.33 2H17"></path>
        </svg>
    `;

    // いいね等のアイコンボタンに揃えた、アイコンのみのカスタムボタンを生成するヘルパー関数
    function createIconActionButton(actionType, ariaLabel, iconSvg, onClick) {
        const config = ACTION_CONFIG[actionType];
        const defaultColor = "rgb(113, 118, 123)";
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = `custom-btn-${actionType}`;
        btn.setAttribute("aria-label", ariaLabel);
        btn.title = ariaLabel;
        btn.innerHTML = iconSvg;

        btn.style.cssText = `
            background-color: transparent;
            border: none;
            border-radius: 9999px;
            color: ${defaultColor};
            cursor: pointer;
            width: 34.75px;
            height: 34.75px;
            padding: 0;
            margin-left: 4px;
            margin-right: 4px;
            flex: none;
            display: inline-flex;
            align-items: center;
            justify-content: center;
            transition: all 0.2s;
            user-select: none;
        `;

        btn.onmouseover = () => {
            if (btn.disabled) return;
            btn.style.backgroundColor = config.hoverBg;
            btn.style.color = config.hoverColor;
        };

        btn.onmouseout = () => {
            if (btn.dataset.state === "done" || btn.dataset.state === "failed") {
                return;
            }
            btn.style.backgroundColor = "transparent";
            btn.style.color = defaultColor;
        };

        btn.onclick = async (e) => {
            e.preventDefault();
            e.stopPropagation();

            if (actionInProgress) return;
            actionInProgress = true;

            const parent = btn.parentElement;
            const actionButtons = document.querySelectorAll(
                'button[class^="custom-btn-"]',
            );
            actionButtons.forEach((button) => (button.disabled = true));

            btn.style.opacity = "0.5";

            let success = false;
            let targetEl = null;
            try {
                success = await onClick();

                if (success) {
                    btn.dataset.state = "done";
                    btn.style.opacity = "1";
                    btn.style.color = config.hoverColor;
                    btn.style.backgroundColor = config.hoverBg;

                    // 処理対象のコンテナ(ツイート)を半透明に
                    targetEl = parent;
                    while (
                        targetEl &&
                        !targetEl.getAttribute("data-custom-action-added")
                    ) {
                        targetEl = targetEl.parentElement;
                    }
                    if (targetEl) {
                        targetEl.style.opacity = "0.3";
                        targetEl.style.pointerEvents = "none";
                    }
                } else {
                    btn.dataset.state = "failed";
                    btn.style.opacity = "1";
                    btn.style.color = "red";
                }
            } catch (error) {
                console.error(`Custom ${actionType} action failed:`, error);
                btn.dataset.state = "failed";
                btn.style.opacity = "1";
                btn.style.color = "red";
            } finally {
                actionInProgress = false;
                document
                    .querySelectorAll('button[class^="custom-btn-"]')
                    .forEach((button) => {
                        const isCompletedTarget =
                            success && targetEl?.contains(button);
                        button.disabled = Boolean(isCompletedTarget);
                    });
            }
        };

        return btn;
    }

    // 新UIのポストはdata-testidを持たないため、旧UIにはない新UI専用部品の三点メニューを持つarticleを新UIのポストとみなす。
    const NEW_UI_MENU_BUTTON_SELECTOR =
        'button[data-slot="xds-menu-trigger"][aria-haspopup="menu"]';

    function getUnprocessedPosts() {
        const oldPosts = document.querySelectorAll(
            'article[data-testid="tweet"]:not([data-custom-action-added])',
        );
        const newPosts = [
            ...document.querySelectorAll(
                "article:not([data-testid]):not([data-custom-action-added])",
            ),
        ].filter(
            // リポストは「リポストしました」の見出しを持つ外側のarticleが本体のarticleを包む二重構造で、外側の最初の三点メニューは本体のものになる。
            // 外側も対象にすると同じ三点メニューの前にボタンが2組入るため、最初の三点メニューが自分自身に属するarticleだけを対象にする。
            (article) =>
                article
                    .querySelector(NEW_UI_MENU_BUTTON_SELECTOR)
                    ?.closest("article") === article,
        );
        return [...oldPosts, ...newPosts];
    }

    function getPostMenuButton(post) {
        // 新UIではリポスト・共有もメニューボタンだが、ヘッダーの三点メニューが常にDOM順で最初に来る。
        // 詳細ページでは返信欄の三点メニューもarticle内に入るが、これもヘッダーより後ろにある。
        return (
            post.querySelector('[data-testid="caret"]') ||
            post.querySelector(NEW_UI_MENU_BUTTON_SELECTOR)
        );
    }

    function getGrokButton(post, menuBtn) {
        // 旧UIのGrokボタンはヘッダーから下部のアクションバー(role="group")へ移されたため、アクションバー内のものは基準にしない。
        // 基準にすると placeNotInterestedButton の遡りがヘッダーとアクションバーの共通祖先まで達し、ボタンがヘッダーの上に挿入される。
        const oldGrokBtn = [...post.querySelectorAll("[aria-label]")].find(
            (el) =>
                (el.getAttribute("aria-label") || "")
                    .toLocaleLowerCase()
                    .includes("grok") && !el.closest('[role="group"]'),
        );
        if (oldGrokBtn) return oldGrokBtn;

        // 新UIのGrokボタンのラベルは「このポストを説明する」等で"grok"を含まないため、三点メニューと同じ親に並ぶ通常ボタンとして探す。
        return (
            [
                ...menuBtn.parentElement.querySelectorAll(
                    'button[data-slot="xds-button"]',
                ),
            ].find((button) => button !== menuBtn) || null
        );
    }

    // Grokアクションボタンとカスタムボタン(Mute等)の間に「興味がない」ボタンを配置する
    function placeNotInterestedButton(
        tweet,
        targetContainer,
        grokBtn,
        notInterestedBtn,
    ) {
        // 新UIではGrokボタンが三点メニューと同じコンテナ内にある。
        if (grokBtn && targetContainer.contains(grokBtn)) {
            const grokBranch = [...targetContainer.children].find((child) =>
                child.contains(grokBtn),
            );
            targetContainer.insertBefore(notInterestedBtn, grokBranch);
            return;
        }

        // 旧UIではGrokボタンが別の分岐にあるため、それを内包する分岐が見つかった位置に挿入する。
        if (grokBtn) {
            let node = targetContainer;
            while (node.parentElement && node !== tweet) {
                const parent = node.parentElement;
                const grokSideSibling = [...parent.children].find(
                    (child) => child !== node && child.contains(grokBtn),
                );
                if (grokSideSibling) {
                    parent.insertBefore(notInterestedBtn, node);
                    return;
                }
                node = parent;
            }
        }

        // Grokボタンが見つからない場合はMuteボタンなどの直前に配置する。
        targetContainer.insertBefore(
            notInterestedBtn,
            targetContainer.firstChild,
        );
    }

    // サイドバーのアカウント切り替えボタンから自分のハンドルを取得する
    function getCurrentUserHandle() {
        const accountSwitcher = document.querySelector(
            '[data-testid="SideNav_AccountSwitcher_Button"]',
        );
        if (accountSwitcher) {
            const handleSpan = [
                ...accountSwitcher.querySelectorAll("span"),
            ].find((span) => span.textContent.trim().startsWith("@"));
            return handleSpan ? handleSpan.textContent.trim().slice(1) : null;
        }

        // 新UIのアカウントメニューはaria-labelが表示言語に依存するため、ポストの外でアバター画像(alt="@ハンドル")を持つメニューボタンとして探す。
        // サイドバーはheader要素の外にある。header内にもアバター付きのボタンがあるが、それはモバイル幅用の非表示要素でaria-haspopupを持たない。
        const avatar = [
            ...document.querySelectorAll(
                'button[aria-haspopup="menu"] img[alt^="@"]',
            ),
        ].find((img) => !img.closest("article"));
        return avatar ? avatar.getAttribute("alt").slice(1) : null;
    }

    // ポストの投稿者のハンドルを取得する
    function getTweetAuthorHandle(tweet) {
        // 新UIにはUser-Nameがない。
        // リポスト表示ではリポストした人へのリンクが先に来るため、先頭のリンクではなく"@"で始まるハンドル表記のリンクを使う。
        const link =
            tweet.querySelector('[data-testid="User-Name"] a[href^="/"]') ||
            [...tweet.querySelectorAll('a[href^="/"]')].find((a) =>
                a.textContent.trim().startsWith("@"),
            );
        if (!link) return null;
        return link.getAttribute("href").split("/").filter(Boolean)[0] || null;
    }

    // 新UIのフォロー中一覧には三点メニューがなく、フォロー中の相手にだけ確認ダイアログを開く解除ボタンがある。
    // フォローしていない相手の「フォロー」ボタンはダイアログを開かないため、aria-haspopupで区別する。
    function getNativeUnfollowButton(cell) {
        return (
            cell.querySelector('button[data-testid$="-unfollow"]') ||
            cell.querySelector(
                'button[data-slot="xds-button"][aria-haspopup="dialog"]',
            )
        );
    }

    // 各要素にボタンを追加する処理
    function addActionButtons() {
        // 1. タイムライン等のツイートに対する処理
        const currentUserHandle = getCurrentUserHandle();
        getUnprocessedPosts().forEach((tweet) => {
            const caret = getPostMenuButton(tweet);
            if (!caret) return;

            const targetContainer = caret.parentElement;
            if (!targetContainer) return;

            const getMenuButton = () => getPostMenuButton(tweet);

            tweet.setAttribute("data-custom-action-added", "true");

            const authorHandle = getTweetAuthorHandle(tweet);
            const isOwnPost =
                currentUserHandle &&
                authorHandle &&
                authorHandle.toLocaleLowerCase() ===
                    currentUserHandle.toLocaleLowerCase();

            // 自分のポストはブロック・ミュート・興味がない操作ができないため、代わりにDeleteのみ表示する。
            if (!isOwnPost) {
                // カスタムボタンの挿入でコンテナの子が変わる前にGrokボタンを特定しておく。
                const grokBtn = getGrokButton(tweet, caret);

                const blockBtn = createActionButton("Block", "block", () =>
                    executeCurrentMenuAction(getMenuButton, "block"),
                );
                const muteBtn = createActionButton("Mute", "mute", () =>
                    executeCurrentMenuAction(getMenuButton, "mute"),
                );

                targetContainer.insertBefore(blockBtn, caret);
                targetContainer.insertBefore(muteBtn, blockBtn);

                const notInterestedBtn = createIconActionButton(
                    "notInterested",
                    "Not interested",
                    NOT_INTERESTED_ICON_SVG,
                    () =>
                        executeCurrentMenuAction(
                            getMenuButton,
                            "notInterested",
                        ),
                );
                placeNotInterestedButton(
                    tweet,
                    targetContainer,
                    grokBtn,
                    notInterestedBtn,
                );
            } else {
                const deleteBtn = createActionButton("Delete", "delete", () =>
                    executeCurrentMenuAction(getMenuButton, "delete"),
                );

                targetContainer.insertBefore(deleteBtn, caret);
            }
        });

        // 2. フォロー中・フォロワー一覧のユーザーセルに対する処理
        const currentPage = location.pathname.split("/").filter(Boolean).at(-1);
        const isFollowingPage = currentPage === "following";
        const isFollowersPage = currentPage === "followers";
        const userCells = document.querySelectorAll('[data-testid="UserCell"]');
        userCells.forEach((cell) => {
            const existingUnfollowBtn = cell.querySelector(
                ".custom-btn-unfollow",
            );
            const existingRemoveFollowerBtn = cell.querySelector(
                ".custom-btn-removeFollower",
            );
            const existingBlockBtn = cell.querySelector(".custom-btn-block");

            if (isFollowingPage) {
                // SPA遷移でフォロワー一覧用ボタンが残っていた場合は置き換える。
                if (
                    existingUnfollowBtn &&
                    !existingRemoveFollowerBtn &&
                    !existingBlockBtn
                ) {
                    return;
                }
                existingUnfollowBtn?.remove();
                existingRemoveFollowerBtn?.remove();
                existingBlockBtn?.remove();

                // フォロー中一覧には三点メニューがなく、標準の解除ボタンがある。
                const nativeUnfollowBtn = getNativeUnfollowButton(cell);
                if (!nativeUnfollowBtn) return;

                const targetContainer = nativeUnfollowBtn.parentElement;
                if (!targetContainer) return;

                cell.setAttribute("data-custom-action-added", "true");

                const unfollowBtn = createActionButton(
                    "Unfollow",
                    "unfollow",
                    () => executeUnfollowButton(cell),
                    { waitForReset: () => waitForRefollow(cell) },
                );

                targetContainer.style.setProperty(
                    "display",
                    "inline-flex",
                    "important",
                );
                targetContainer.style.setProperty(
                    "flex-direction",
                    "row",
                    "important",
                );
                targetContainer.style.setProperty(
                    "flex-wrap",
                    "nowrap",
                    "important",
                );
                targetContainer.style.setProperty(
                    "align-items",
                    "center",
                    "important",
                );
                targetContainer.style.setProperty("gap", "8px", "important");
                unfollowBtn.style.marginRight = "0";
                targetContainer.appendChild(unfollowBtn);
                return;
            }

            // フォロワー一覧では「フォロワーを削除」だけを対象にする。
            const expectedActionBtn = isFollowersPage
                ? existingRemoveFollowerBtn
                : existingUnfollowBtn;
            if (expectedActionBtn && existingBlockBtn) return;

            const oldActionButtons = [
                existingUnfollowBtn,
                existingRemoveFollowerBtn,
            ].filter(Boolean);
            const oldContainers = new Set(
                oldActionButtons.map((button) => button.parentElement),
            );
            oldActionButtons.forEach((button) => button.remove());
            oldContainers.forEach((container) => {
                container?.style.removeProperty("display");
                container?.style.removeProperty("flex-direction");
                container?.style.removeProperty("flex-wrap");
                container?.style.removeProperty("align-items");
                container?.style.removeProperty("gap");
            });
            existingBlockBtn?.remove();

            const menuBtn = cell.querySelector('[aria-haspopup="menu"]');
            if (!menuBtn) return;

            const targetContainer = menuBtn.parentElement;
            if (!targetContainer) return;

            cell.setAttribute("data-custom-action-added", "true");

            const getMenuButton = () =>
                cell.querySelector('[aria-haspopup="menu"]');
            const blockBtn = createActionButton("Block", "block", () =>
                executeCurrentMenuAction(getMenuButton, "block"),
            );
            const actionType = isFollowersPage ? "removeFollower" : "unfollow";
            const unfollowBtn = createActionButton("Unfollow", actionType, () =>
                executeCurrentMenuAction(getMenuButton, actionType),
            );

            targetContainer.insertBefore(blockBtn, menuBtn);
            targetContainer.insertBefore(unfollowBtn, blockBtn);
        });

        // 3. 新UIのフォロー中・フォロワー一覧に対する処理
        // 新UIの一覧にはdata-testidも一覧の種類を示すidもない(以前あった "urt:following:<ハンドル>" のidは2026年12月時点で消えた)ため、旧UIと同じくURLで判定する。
        const newUiListCells =
            isFollowingPage || isFollowersPage
                ? document.querySelectorAll("main section li[data-index]")
                : [];
        newUiListCells.forEach((cell) => {
            // 一覧以外のliや旧UIのセルを誤って対象にしないよう、ポストや旧UIのセルを含むliは除外する。
            if (cell.querySelector('article, [data-testid="UserCell"]')) {
                return;
            }

            // SPA遷移で別の一覧用のボタンが残っていた場合に備え、今の一覧に合わないボタンを取り除く。
            const staleSelector = isFollowingPage
                ? ".custom-btn-removeFollower, .custom-btn-block"
                : ".custom-btn-unfollow";
            cell.querySelectorAll(staleSelector).forEach((button) =>
                button.remove(),
            );

            if (isFollowingPage) {
                // フォロー中一覧の行には三点メニューがないため、標準の解除ボタンを使う。
                if (cell.querySelector(".custom-btn-unfollow")) return;

                // 標準ボタンの親はボタンと別のspanを同じセルに重ねるinline-gridで、中に入れると縦に積まれるため、その外側の横並びの行に入れる。
                const nativeUnfollowWrapper =
                    getNativeUnfollowButton(cell)?.parentElement;
                if (!nativeUnfollowWrapper?.parentElement) return;

                cell.setAttribute("data-custom-action-added", "true");

                const unfollowBtn = createActionButton(
                    "Unfollow",
                    "unfollow",
                    () => executeUnfollowButton(cell),
                    { waitForReset: () => waitForRefollow(cell) },
                );
                // 行はjustify-between(左に名前、右に標準ボタン)のため、左の余白をautoにして標準ボタンの隣へ寄せ、間隔は行のgapに任せる。
                unfollowBtn.style.marginLeft = "auto";
                unfollowBtn.style.marginRight = "0";
                nativeUnfollowWrapper.parentElement.insertBefore(
                    unfollowBtn,
                    nativeUnfollowWrapper,
                );
                return;
            }

            // フォロワー一覧の行には「もっと見る」メニューがあり、フォロワー削除とブロックを含む。
            if (cell.querySelector(".custom-btn-removeFollower")) return;

            const getMenuButton = () =>
                cell.querySelector(NEW_UI_MENU_BUTTON_SELECTOR);
            const menuBtn = getMenuButton();
            if (!menuBtn?.parentElement) return;

            cell.setAttribute("data-custom-action-added", "true");

            const blockBtn = createActionButton("Block", "block", () =>
                executeCurrentMenuAction(getMenuButton, "block"),
            );
            const removeFollowerBtn = createActionButton(
                "Unfollow",
                "removeFollower",
                () =>
                    executeCurrentMenuAction(
                        getMenuButton,
                        "removeFollower",
                    ),
            );
            menuBtn.parentElement.insertBefore(blockBtn, menuBtn);
            menuBtn.parentElement.insertBefore(removeFollowerBtn, blockBtn);
        });
    }

    let addButtonsScheduled = false;
    function scheduleAddActionButtons() {
        if (addButtonsScheduled) return;
        addButtonsScheduled = true;
        requestAnimationFrame(() => {
            addButtonsScheduled = false;
            addActionButtons();
        });
    }

    const observer = new MutationObserver((mutations) => {
        if (mutations.some((mutation) => mutation.addedNodes.length > 0)) {
            scheduleAddActionButtons();
        }
    });

    observer.observe(document.body, {
        childList: true,
        subtree: true,
    });

    // 初期実行
    addActionButtons();
})();
