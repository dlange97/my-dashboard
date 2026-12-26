<?php

declare(strict_types=1);

namespace App\Checklist;

/** Resource condition of a sync operation, next to its permission (C0 §3, SR-C1/SR-C3). */
enum AccessRule: string
{
    /** New template: nothing to check beyond the permission. */
    case None = 'none';
    /** Owner or active recipient of the template; the template must not be in the trash. */
    case Template = 'template';
    /** Owner of the template only. */
    case TemplateOwner = 'template_owner';
    /** Access to the template of the run (or, after a purge, a frozen participant). */
    case Run = 'run';
    /** The starter with current access, or the template owner. */
    case RunDelete = 'run_delete';
}
