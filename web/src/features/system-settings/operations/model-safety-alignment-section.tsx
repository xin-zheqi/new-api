/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import { zodResolver } from '@hookform/resolvers/zod'
import { useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import * as z from 'zod'

import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormLabel,
} from '@/components/ui/form'
import { Switch } from '@/components/ui/switch'

import {
  SettingsForm,
  SettingsSwitchContent,
  SettingsSwitchItem,
} from '../components/settings-form-layout'
import { SettingsPageFormActions } from '../components/settings-page-context'
import { SettingsSection } from '../components/settings-section'
import { useResetForm } from '../hooks/use-reset-form'
import { useUpdateOption } from '../hooks/use-update-option'

const modelSafetyAlignmentSchema = z.object({
  UpstreamRiskRecordingEnabled: z.boolean(),
})

type ModelSafetyAlignmentFormValues = z.infer<typeof modelSafetyAlignmentSchema>

type ModelSafetyAlignmentSectionProps = {
  defaultValues: ModelSafetyAlignmentFormValues
}

export function ModelSafetyAlignmentSection({
  defaultValues,
}: ModelSafetyAlignmentSectionProps) {
  const { t } = useTranslation()
  const updateOption = useUpdateOption()
  const form = useForm<ModelSafetyAlignmentFormValues>({
    resolver: zodResolver(modelSafetyAlignmentSchema),
    defaultValues,
  })

  useResetForm(form, defaultValues)

  const onSubmit = (values: ModelSafetyAlignmentFormValues) => {
    if (
      values.UpstreamRiskRecordingEnabled ===
      defaultValues.UpstreamRiskRecordingEnabled
    ) {
      return
    }

    updateOption.mutate({
      key: 'UpstreamRiskRecordingEnabled',
      value: values.UpstreamRiskRecordingEnabled,
    })
  }

  return (
    <SettingsSection title={t('Model Safety Alignment')}>
      <Form {...form}>
        <SettingsForm onSubmit={form.handleSubmit(onSubmit)}>
          <SettingsPageFormActions
            onSave={form.handleSubmit(onSubmit)}
            isSaving={updateOption.isPending}
          />
          <FormField
            control={form.control}
            name='UpstreamRiskRecordingEnabled'
            render={({ field }) => (
              <SettingsSwitchItem>
                <SettingsSwitchContent>
                  <FormLabel>{t('Record upstream risk details')}</FormLabel>
                  <FormDescription>
                    {t(
                      'Save request details when an upstream returns cyber_policy.'
                    )}
                  </FormDescription>
                </SettingsSwitchContent>
                <FormControl>
                  <Switch
                    checked={field.value}
                    onCheckedChange={field.onChange}
                  />
                </FormControl>
              </SettingsSwitchItem>
            )}
          />
        </SettingsForm>
      </Form>
    </SettingsSection>
  )
}
